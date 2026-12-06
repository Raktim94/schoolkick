import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });
const A = '/api/v1';
async function school(name: string) {
  const o = client(env.app);
  await o.post(`${A}/tenants`, { institution: name, name: 'Owner', email: `o@${name}.test`, password: PW, timezone: 'Asia/Kolkata' });
  const ownerId = (await env.db.query('select id from users where email = $1', [`o@${name}.test`])).rows[0].id as string;
  return { o, ownerId };
}
const person = async (s: Awaited<ReturnType<typeof school>>, email: string, roles: string[]) => {
  const id = (await s.o.post(`${A}/users`, { email, name: 'Person ' + email.split('@')[0], password: PW, roles })).data.id as string;
  const c = client(env.app); await c.post(`${A}/auth/login`, { email, password: PW });
  return { id, c };
};

describe('custom roles', () => {
  it('assigns a bundle of base roles, protects the last owner, blocks self-edit and privilege escalation', async () => {
    const s = await school('roles');
    const cat = (await s.o.get(`${A}/roles/catalog`)).data;
    assert.ok(cat.permissions.length > 100 && cat.permissions.every((p: any) => Array.isArray(p.roles)), 'every route declares who may call it');
    const clerk = (await s.o.post(`${A}/roles`, { name: 'Fee clerk', baseRoles: ['finance'] })).data.id;
    const bad = await s.o.post(`${A}/roles`, { name: 'Weird', baseRoles: ['superuser'] });
    assert.equal(bad.status, 400);
    const p = await person(s, 'clerk@roles.test', ['teacher']);
    assert.equal((await p.c.get(`${A}/fees/invoices`)).status, 403);
    assert.equal((await s.o.post(`${A}/roles/assign`, { userId: p.id, roleId: clerk })).status, 200);
    assert.equal((await p.c.get(`${A}/fees/invoices`)).status, 401, 'sessions end so the new access applies at next sign-in');
    await p.c.post(`${A}/auth/login`, { email: 'clerk@roles.test', password: PW });
    assert.notEqual((await p.c.get(`${A}/fees/invoices`)).status, 403);
    const eff = (await s.o.get(`${A}/roles/effective/${p.id}`)).data;
    assert.deepEqual(eff.roles, ['finance']); assert.ok(eff.canCall.some((r: any) => r.path === '/refunds' || r.path.startsWith('/fees')));
    // escalation: the clerk (finance) cannot create roles, assign roles or read the catalog
    assert.equal((await p.c.post(`${A}/roles`, { name: 'Boss', baseRoles: ['owner'] })).status, 403);
    assert.equal((await p.c.post(`${A}/roles/assign`, { userId: p.id, roleId: clerk })).status, 403);
    assert.equal((await p.c.get(`${A}/roles/catalog`)).status, 403);
    // an owner cannot change their own role, and the last owner cannot be demoted
    const boss = (await s.o.post(`${A}/roles`, { name: 'Head', baseRoles: ['owner'] })).data.id;
    assert.equal((await s.o.post(`${A}/roles/assign`, { userId: s.ownerId, roleId: boss })).status, 403);
    const o2 = await person(s, 'o2@roles.test', ['teacher']);
    await s.o.post(`${A}/roles/assign`, { userId: o2.id, roleId: boss });
    await o2.c.post(`${A}/auth/login`, { email: 'o2@roles.test', password: PW });
    assert.equal((await o2.c.post(`${A}/roles/assign`, { userId: s.ownerId, roleId: clerk })).status, 200, 'a second owner may demote the first');
    const last = await o2.c.post(`${A}/roles/assign`, { userId: o2.id, roleId: clerk });
    assert.equal(last.status, 403, 'not their own');
    const lone = (await env.db.query(`select count(*)::int n from users u join tenants t on t.id = u.tenant_id where t.name = 'roles' and 'owner' = any(u.roles) and u.active`)).rows[0].n;
    assert.equal(lone, 1);
    const demoteLast = await s.o.post(`${A}/roles/assign`, { userId: o2.id, roleId: clerk }).catch(() => null);
    assert.ok(!demoteLast || demoteLast.status === 401, 'the demoted first owner has no access any more');
    assert.equal((await env.db.query(`select count(*)::int n from audit_events where action like 'role.%'`)).rows[0].n >= 3, true, 'role changes are audited');
  });
});

describe('campuses', () => {
  it('keeps a campus administrator inside their own campus, and records transfers', async () => {
    const s = await school('campus');
    const north = (await s.o.post(`${A}/campuses`, { name: 'North' })).data.id, south = (await s.o.post(`${A}/campuses`, { name: 'South' })).data.id;
    const a = (await s.o.post(`${A}/learners`, { name: 'Asha North', externalId: 'N1' })).data.id, b = (await s.o.post(`${A}/learners`, { name: 'Ben South', externalId: 'S1' })).data.id;
    await s.o.post(`${A}/campuses/tag`, { kind: 'learner', id: a, campusId: north }); await s.o.post(`${A}/campuses/tag`, { kind: 'learner', id: b, campusId: south });
    const cls = (await s.o.post(`${A}/classes`, { name: 'Class 5S' })).data.id;
    await s.o.post(`${A}/campuses/tag`, { kind: 'class', id: cls, campusId: south });
    const admin = await person(s, 'north@campus.test', ['registrar']);
    assert.equal((await s.o.post(`${A}/campuses/assign-user`, { userId: s.ownerId, campusId: north })).status, 400, 'owners stay school-wide');
    await s.o.post(`${A}/campuses/assign-user`, { userId: admin.id, campusId: north });
    await admin.c.post(`${A}/auth/login`, { email: 'north@campus.test', password: PW });
    const seen = (await admin.c.get(`${A}/learners`)).data.learners.map((l: any) => l.name);
    assert.deepEqual(seen, ['Asha North'], 'the other campus is invisible');
    const people = (await admin.c.get(`${A}/users`)).data.users.map((u: any) => u.email);
    assert.ok(people.includes('north@campus.test') && !people.includes('o@campus.test'), 'staff of other campuses and the school-wide owner are not listed');
    const reg = await admin.c.bytes(`${A}/reports/learner-register.csv`);
    assert.equal(reg.status, 200); assert.ok(reg.body.toString().includes('Asha North') && !reg.body.toString().includes('Ben South'), 'the regulator register export is campus-scoped');
    assert.ok(!(await admin.c.get(`${A}/staff`)).data.staff.some((u: any) => u.id === s.ownerId), 'staff list is scoped too');
    assert.equal((await admin.c.get(`${A}/classes`)).data.classes.length, 0);
    assert.equal((await admin.c.get(`${A}/campuses`)).data.campuses.length, 1);
    const ov = (await admin.c.get(`${A}/campuses/overview`)).data;
    assert.equal(ov.campuses.length, 1); assert.equal(ov.campuses[0].learners, 1);
    assert.equal((await admin.c.post(`${A}/campuses/transfer`, { learnerId: a, toCampusId: south })).status, 403);
    const own = await admin.c.post(`${A}/learners`, { name: 'New North', externalId: 'N2' });
    assert.equal(own.status, 201);
    assert.equal((await env.db.query('select campus_id from learners where id = $1', [own.data.id])).rows[0].campus_id, north, 'new learners join the creator’s campus');
    assert.equal((await s.o.post(`${A}/campuses/transfer`, { learnerId: a, toCampusId: south, reason: 'Family moved' })).status, 200);
    assert.deepEqual((await admin.c.get(`${A}/learners`)).data.learners.map((l: any) => l.name), ['New North']);
    assert.equal((await s.o.get(`${A}/campuses/overview`)).data.campuses.find((c: any) => c.name === 'South').learners, 2);
    assert.equal((await env.db.query('select count(*)::int n from campus_transfers')).rows[0].n, 1);
  });
});
