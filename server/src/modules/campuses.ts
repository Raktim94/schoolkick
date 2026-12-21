import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { stash } from './recycle.ts';
import { bad, str, uuid } from '../validate.ts';

const STAFF = ['owner', 'registrar'] as const;

export function campusesModule(k: Kernel) {
  // A campus-scoped administrator is limited by row-level security on learners and classes; these management routes are for school-wide staff.
  const wide = (x: Ctx) => { if (x.p.campusId) throw new ApiError(403, 'forbidden', 'This needs a school-wide administrator, not a campus administrator'); };
  k.secure('post', '/campuses', ['owner'], 'Add a campus', async (x) => {
    const b = await x.body();
    return x.c.json({ id: (await x.q.query('insert into campuses (tenant_id, name) values ($1,$2) returning id', [x.p.tenantId, str(b.name, 'name', 2, 80)]).catch((e) => { if (e.code === '23505') throw bad('That campus already exists'); throw e; })).rows[0].id }, 201);
  });
  k.secure('get', '/campuses', [...STAFF], 'Campuses (a campus administrator sees only their own)', async ({ q, p }) => ({
    campuses: (await q.query('select id, name from campuses where tenant_id = $1 and ($2::uuid is null or id = $2) order by name', [p.tenantId, p.campusId])).rows }));
  k.secure('post', '/departments', ['owner'], 'Add a department (optionally within a campus)', async (x) => {
    const b = await x.body();
    return x.c.json({ id: (await x.q.query('insert into departments (tenant_id, campus_id, name) values ($1,$2,$3) returning id', [x.p.tenantId, b.campusId ? uuid(b.campusId, 'campusId') : null, str(b.name, 'name', 2, 80)]).catch((e) => { if (e.code === '23505') throw bad('That department already exists'); throw e; })).rows[0].id }, 201);
  });
  k.secure('get', '/departments', [...STAFF, 'teacher'], 'Departments', async ({ q, p }) => ({
    departments: (await q.query(`select d.id, d.name, c.name as campus from departments d left join campuses c on c.id = d.campus_id where d.tenant_id = $1 and ($2::uuid is null or d.campus_id = $2) order by d.name`, [p.tenantId, p.campusId])).rows }));
  k.secure('post', '/campuses/assign-user', ['owner'], 'Limit a person to one campus (and department). Owners always see the whole school.', async (x) => {
    const b = await x.body(), uid = uuid(b.userId, 'userId');
    const u = (await x.q.query('select roles from users where id = $1 and tenant_id = $2', [uid, x.p.tenantId])).rows[0];
    if (!u) throw new ApiError(404, 'not_found', 'Person not found');
    if (b.campusId && u.roles.includes('owner')) throw bad('An owner always sees the whole school and cannot be limited to a campus');
    if (b.campusId && !(await x.q.query('select 1 from campuses where id::text = $1 and tenant_id = $2', [uuid(b.campusId, 'campusId'), x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'Campus not found');
    await x.q.query('update users set campus_id = $2, department_id = $3 where id = $1', [uid, b.campusId ?? null, b.departmentId ? uuid(b.departmentId, 'departmentId') : null]);
    await x.q.query('delete from sessions where user_id = $1', [uid]);
    await x.audit('campus.assign_user', 'user', uid, { campusId: b.campusId ?? null });
    return { ok: true };
  });
  k.secure('post', '/campuses/tag', [...STAFF], 'Put a learner or class on a campus', async (x) => {
    wide(x);
    const b = await x.body(), table = b.kind === 'class' ? 'classes' : b.kind === 'learner' ? 'learners' : null;
    if (!table) throw bad('kind must be learner or class');
    if (b.campusId && !(await x.q.query('select 1 from campuses where id::text = $1 and tenant_id = $2', [uuid(b.campusId, 'campusId'), x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'Campus not found');
    const r = await x.q.query(`update ${table} set campus_id = $3 where id::text = $1 and tenant_id = $2 returning id`, [uuid(b.id, 'id'), x.p.tenantId, b.campusId ?? null]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Not found');
    await x.audit('campus.tag', String(b.kind), r.rows[0].id, { campusId: b.campusId ?? null });
    return { ok: true };
  });
  k.secure('post', '/campuses/transfer', [...STAFF], 'Move a learner to another campus (recorded)', async (x) => {
    wide(x);
    const b = await x.body(), l = (await x.q.query('select id, campus_id from learners where id::text = $1 and tenant_id = $2', [uuid(b.learnerId, 'learnerId'), x.p.tenantId])).rows[0];
    if (!l) throw new ApiError(404, 'not_found', 'Learner not found');
    if (!(await x.q.query('select 1 from campuses where id::text = $1 and tenant_id = $2', [uuid(b.toCampusId, 'toCampusId'), x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'Campus not found');
    if (l.campus_id === b.toCampusId) throw new ApiError(409, 'same_campus', 'The learner is already on that campus');
    await x.q.query('update learners set campus_id = $2 where id = $1', [l.id, b.toCampusId]);
    // Classes belong to a campus, so class places do not travel; they are kept in the recycle bin in case the transfer was a mistake.
    const places = Number((await x.q.query('select count(*)::int n from enrollments where learner_id = $1', [l.id])).rows[0].n);
    const rec = places ? await stash(x, 'enrollments', `Class places of ${(await x.q.query('select name from learners where id = $1', [l.id])).rows[0].name} (${places})`, { enrollments: { col: 'learner_id', val: l.id } }) : null;
    await x.q.query('delete from enrollments where learner_id = $1', [l.id]);
    await x.q.query('insert into campus_transfers (tenant_id, learner_id, from_campus, to_campus, reason, actor_id) values ($1,$2,$3,$4,$5,$6)', [x.p.tenantId, l.id, l.campus_id, b.toCampusId, b.reason ? str(b.reason, 'reason', 1, 300) : null, x.p.userId]);
    await x.audit('campus.transfer', 'learner', l.id, { from: l.campus_id, to: b.toCampusId });
    return { ok: true, ...(rec ?? {}), removedFromClasses: places };
  });
  k.secure('get', '/campuses/overview', [...STAFF], 'Learners, classes and staff per campus (scoped to your campus if you have one)', async ({ q, p }) => ({
    campuses: (await q.query(`select c.id, c.name,
      (select count(*)::int from learners l where l.campus_id = c.id and not l.archived) as learners,
      (select count(*)::int from classes cl where cl.campus_id = c.id) as classes,
      (select count(*)::int from users u where u.campus_id = c.id and u.active) as staff
      from campuses c where c.tenant_id = $1 and ($2::uuid is null or c.id = $2) order by c.name`, [p.tenantId, p.campusId])).rows,
    unassigned: p.campusId ? null : (await q.query(`select (select count(*)::int from learners where campus_id is null and not archived) as learners, (select count(*)::int from classes where campus_id is null) as classes`)).rows[0],
  }));
}
