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
  return o;
}
const call = async (key: string, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
  const res = await env.app.request(`http://localhost${A}${path}`, { method, headers: { authorization: `Bearer ${key}`, host: 'localhost', ...(typeof body === 'string' ? { 'content-type': 'text/csv' } : { 'content-type': 'application/json' }), ...extra }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) as any, headers: res.headers };
};
const key = async (o: ReturnType<typeof client>, scopes: string[]) => (await o.post(`${A}/api-keys`, { name: `k-${scopes.join('-')}`.slice(0, 70), scopes })).data.secret as string;

describe('website API', () => {
  it('adds students, parents and classes by JSON or CSV, all or nothing, within a key’s scopes', async () => {
    const o = await school('pub1');
    const w = await key(o, ['people:write', 'people:read', 'imports:write', 'attendance:read']);
    const bad = await call(w, 'POST', '/public/learners', { rows: [{ name: 'Asha Rao', externalId: 'A1', classes: ['6A'], guardians: [{ email: 'meera@pub1.test', name: 'Meera' }] }, { name: 'X' }] });
    assert.equal(bad.status, 400);
    assert.equal(bad.data.error.code, 'invalid_rows');
    assert.equal((await env.db.query(`select count(*)::int n from learners`)).rows[0].n, 0, 'nothing is created when one row is wrong');
    const dry = await call(w, 'POST', '/public/learners?dryRun=1', { name: 'Asha Rao', externalId: 'A1', classes: ['6A'], guardianEmail: 'meera@pub1.test' });
    assert.equal(dry.data.dryRun, true);
    const ok = await call(w, 'POST', '/public/learners', { rows: [{ name: 'Asha Rao', externalId: 'A1', classes: ['6A'], guardians: [{ email: 'meera@pub1.test', name: 'Meera Rao' }] }, { name: 'Ben Roy', externalId: 'A2', class: '6A' }] });
    assert.equal(ok.status, 201);
    assert.equal(ok.data.newAccounts.length, 1);
    const cls = (await call(w, 'GET', '/public/classes')).data.classes;
    assert.equal(cls.length, 1); assert.equal(cls[0].learners, 2);
    const link = await call(w, 'POST', '/public/links', { studentId: 'A2', guardianEmail: 'meera@pub1.test' });
    assert.equal(link.status, 201);
    const gs = (await call(w, 'GET', '/public/guardians')).data.guardians;
    assert.deepEqual(gs[0].studentIds, ['A1', 'A2']);
    const csv = await call(w, 'POST', '/public/imports?kind=enrolments', 'student_id,class\nA1,6B\nA2,6B');
    assert.equal(csv.status, 201);
    assert.equal((await call(w, 'GET', '/public/classes')).data.classes.length, 2);
    assert.equal((await call(w, 'POST', '/public/staff', { name: 'Mr Rao', email: 'rao@pub1.test' })).status, 403, 'staff needs the admin scope');
    assert.equal((await call(w, 'POST', '/public/imports?kind=staff', 'name,email\nA B,ab@pub1.test')).status, 403);
    assert.equal((await call(w, 'GET', '/public/attendance')).status, 200);
    const reader = await key(o, ['people:read']);
    assert.equal((await call(reader, 'POST', '/public/classes', { name: 'Z' })).status, 403);
    assert.equal((await call(reader, 'GET', '/public/key')).data.school.name, 'pub1');
    const other = await school('pub2'), ok2 = await key(other, ['people:read']);
    assert.equal((await call(ok2, 'GET', '/public/classes')).data.classes.length, 0, 'schools stay apart');
  });

  it('checks a password for a website and signs the person into the app with a one-time link', async () => {
    const o = await school('pub3');
    await o.post(`${A}/users`, { email: 'teach@pub3.test', name: 'Tia Teacher', password: PW, roles: ['teacher'] });
    const login = await key(o, ['auth:login']), sso = await key(o, ['sso:issue']);
    assert.equal((await call(login, 'POST', '/public/auth/login', { email: 'teach@pub3.test', password: 'wrong wrong wrong' })).status, 401);
    const ok = await call(login, 'POST', '/public/auth/login', { email: 'teach@pub3.test', password: PW, next: '/' });
    assert.equal(ok.data.user.roles[0], 'teacher');
    const url = new URL(ok.data.appUrl);
    const go = await env.app.request(`http://localhost${url.pathname}${url.search}`, { headers: { host: 'localhost' } });
    assert.equal(go.status, 302);
    assert.equal(go.headers.get('location'), '/app/');
    const cookie = go.headers.get('set-cookie')!.split(';')[0]!;
    const me = await env.app.request('http://localhost/api/v1/session', { headers: { cookie, host: 'localhost' } });
    assert.equal(((await me.json()) as any).me.name, 'Tia Teacher');
    const again = await env.app.request(`http://localhost${url.pathname}${url.search}`, { headers: { host: 'localhost' } });
    assert.equal(again.headers.get('location'), '/app/?sso=expired', 'a link works once');
    assert.equal(again.headers.get('set-cookie'), null);
    // vouching for someone without a password
    const s = await call(sso, 'POST', '/public/sso/link', { email: 'teach@pub3.test', next: '/timetable' });
    assert.ok(new URL(s.data.appUrl).searchParams.get('next') === '/timetable');
    assert.equal((await call(sso, 'POST', '/public/sso/link', { email: 'o@pub3.test' })).status, 403, 'an administrator cannot be opened without the admin scope');
    assert.equal((await call(sso, 'POST', '/public/sso/link', { email: 'nobody@pub3.test' })).status, 404);
    assert.equal((await call(login, 'POST', '/public/sso/link', { email: 'teach@pub3.test' })).status, 403, 'wrong scope');
    await env.db.query(`update sso_tokens set expires_at = now() - interval '1 minute'`);
    const u2 = new URL(s.data.appUrl);
    assert.equal((await env.app.request(`http://localhost${u2.pathname}${u2.search}`, { headers: { host: 'localhost' } })).headers.get('location'), '/app/?sso=expired');
    // an open redirect is not possible
    const evil = await call(sso, 'POST', '/public/sso/link', { email: 'teach@pub3.test', next: '//evil.example' });
    assert.equal(new URL(evil.data.appUrl).searchParams.get('next'), null);
  });

  it('lets an admin key run the whole school as an agent, but never mint keys or change sign-in security', async () => {
    const o = await school('pub4');
    const admin = await key(o, ['admin']);
    const made = await call(admin, 'POST', '/classes', { name: 'Agent class' });            // no CSRF header, no cookie
    assert.equal(made.status, 201);
    assert.equal((await call(admin, 'GET', '/classes')).data.classes[0].name, 'Agent class');
    assert.equal((await call(admin, 'POST', '/public/staff', { name: 'Mr Rao', email: 'rao@pub4.test', classes: ['Agent class'] })).status, 201);
    assert.equal((await call(admin, 'GET', '/users')).data.users.length, 2);
    assert.equal((await call(admin, 'GET', '/api-keys')).status, 403);
    assert.equal((await call(admin, 'POST', '/api-keys', { name: 'More', scopes: ['admin'] })).status, 403);
    assert.equal((await call(admin, 'POST', '/auth/password/change', { current: PW, next: 'a new long password' })).status, 403);
    const plain = await key(o, ['people:read']);
    assert.equal((await call(plain, 'GET', '/classes')).status, 401, 'a narrow key cannot use signed-in routes');
    const audit = (await env.db.query(`select count(*)::int n from audit_events where meta ? 'apiKey'`)).rows[0].n;
    assert.ok(audit >= 1, 'agent changes are in the audit log');
    // the browser still needs its CSRF header when it uses a cookie
    const noCsrf = await env.app.request('http://localhost/api/v1/classes', { method: 'POST', headers: { host: 'localhost', cookie: 'schoolkick_session=x', 'content-type': 'application/json', authorization: `Bearer ${admin}` }, body: '{"name":"x"}' });
    assert.equal(noCsrf.status, 403);
    // demoting the creator stops the key
    await env.db.query(`update users set roles = '{registrar}' where email = 'o@pub4.test'`);
    assert.equal((await call(admin, 'GET', '/classes')).status, 401);
  });
});
