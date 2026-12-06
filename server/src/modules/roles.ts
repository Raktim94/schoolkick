import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, str, uuid } from '../validate.ts';

const BASE = ['owner', 'registrar', 'teacher', 'finance', 'guardian'];

export function rolesModule(k: Kernel) {
  const baseRoles = (v: unknown) => {
    const r = Array.isArray(v) ? [...new Set(v.map(String))] : [];
    if (!r.length || !r.every((x) => BASE.includes(x))) throw bad(`baseRoles must be a non-empty subset of ${BASE.join(', ')}`);
    if (r.includes('guardian') && r.length > 1) throw bad('The guardian role cannot be mixed with staff roles');
    return r;
  };
  /** Refuse any change that would leave the school without an active owner. `except` lists users whose roles are about to change. */
  const keepAnOwner = async (x: Ctx, change: { userIds: string[]; newRoles: string[] }) => {
    if (change.newRoles.includes('owner')) return;
    const left = (await x.q.query(`select count(*)::int n from users where tenant_id = $1 and active and 'owner' = any(roles) and id <> all($2::uuid[])`, [x.p.tenantId, change.userIds])).rows[0].n;
    if (left < 1) throw new ApiError(409, 'last_owner', 'This would leave the school with no owner. Make someone else an owner first.');
  };

  k.secure('get', '/roles/catalog', ['owner'], 'Every API route and the roles allowed to call it (the permission catalog)', async () => ({
    baseRoles: BASE,
    permissions: k.routes.filter((r) => r.access !== 'public').map((r) => ({ method: r.method.toUpperCase(), path: r.path, summary: r.summary, roles: r.access })),
  }));
  k.secure('get', '/roles', ['owner'], 'Custom roles and how many people hold each', async ({ q, p }) => ({
    roles: (await q.query(`select r.id, r.name, r.description, r.base_roles as "baseRoles", (select count(*)::int from users u where u.custom_role_id = r.id) as members from custom_roles r where r.tenant_id = $1 order by r.name`, [p.tenantId])).rows }));
  k.secure('post', '/roles', ['owner'], 'Create a custom role from the base roles', async (x) => {
    const b = await x.body();
    const r = await x.q.query('insert into custom_roles (tenant_id, name, description, base_roles) values ($1,$2,$3,$4) returning id', [x.p.tenantId, str(b.name, 'name', 2, 60), b.description ? str(b.description, 'description', 1, 300) : null, baseRoles(b.baseRoles)])
      .catch((e) => { if (e.code === '23505') throw bad('A role with that name already exists'); throw e; });
    await x.audit('role.create', 'custom_role', r.rows[0].id, { baseRoles: b.baseRoles });
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  // Editing a role re-applies it to everyone who holds it, so the same safety rules apply as when assigning.
  k.secure('post', '/roles/:id/update', ['owner'], 'Change what a custom role grants (applies to everyone who holds it)', async (x) => {
    const b = await x.body(), role = (await x.q.query('select id, base_roles from custom_roles where id::text = $1 and tenant_id = $2', [uuid(x.param('id'), 'id'), x.p.tenantId])).rows[0];
    if (!role) throw new ApiError(404, 'not_found', 'Role not found');
    const next = b.baseRoles ? baseRoles(b.baseRoles) : role.base_roles as string[];
    const holders = (await x.q.query('select id from users where custom_role_id = $1', [role.id])).rows.map((r) => r.id as string);
    if (holders.includes(x.p.userId)) throw new ApiError(403, 'forbidden', 'You hold this role. Ask another owner to change it, so nobody can edit their own access.');
    await keepAnOwner(x, { userIds: holders, newRoles: next });
    await x.q.query('update custom_roles set base_roles = $2, description = coalesce($3, description) where id = $1', [role.id, next, b.description ? str(b.description, 'description', 1, 300) : null]);
    await x.q.query('update users set roles = $2 where custom_role_id = $1', [role.id, next]);
    await x.q.query('delete from sessions where user_id = any($1::uuid[])', [holders]);
    await x.audit('role.update', 'custom_role', role.id, { from: role.base_roles, to: next, members: holders.length });
    return { ok: true, updated: holders.length };
  });
  k.secure('post', '/roles/assign', ['owner'], 'Give a person a custom role (never your own)', async (x) => {
    const b = await x.body(), uid = uuid(b.userId, 'userId');
    if (uid === x.p.userId) throw new ApiError(403, 'forbidden', 'You cannot change your own role. Ask another owner.');
    const u = (await x.q.query('select id, roles from users where id = $1 and tenant_id = $2 and active', [uid, x.p.tenantId])).rows[0];
    if (!u) throw new ApiError(404, 'not_found', 'Person not found');
    const role = (await x.q.query('select id, name, base_roles from custom_roles where id::text = $1 and tenant_id = $2', [uuid(b.roleId, 'roleId'), x.p.tenantId])).rows[0];
    if (!role) throw new ApiError(404, 'not_found', 'Role not found');
    await keepAnOwner(x, { userIds: [uid], newRoles: role.base_roles });
    await x.q.query('update users set roles = $2, custom_role_id = $3 where id = $1', [uid, role.base_roles, role.id]);
    await x.q.query('delete from sessions where user_id = $1', [uid]);               // they sign in again and get the new access
    await x.audit('role.assign', 'user', uid, { role: role.name, from: u.roles, to: role.base_roles });
    return { ok: true, roles: role.base_roles };
  });
  k.secure('get', '/roles/effective/:userId', ['owner'], 'What one person can actually do, route by route', async (x) => {
    const u = (await x.q.query('select name, roles, campus_id as "campusId" from users where id::text = $1 and tenant_id = $2', [uuid(x.param('userId'), 'userId'), x.p.tenantId])).rows[0];
    if (!u) throw new ApiError(404, 'not_found', 'Person not found');
    return { name: u.name, roles: u.roles, campusId: u.campusId, canCall: k.routes.filter((r) => r.access !== 'public' && (!r.access.length || r.access.some((a) => u.roles.includes(a)))).map((r) => ({ method: r.method.toUpperCase(), path: r.path, summary: r.summary })) };
  });
}
