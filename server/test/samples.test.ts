import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
// @ts-expect-error the documented sample is plain JavaScript on purpose, so a reader can copy it as is
import { enrolStudent, handOver, signIn } from '../../docs/samples/node/schoolkick.mjs';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });
const A = '/api/v1';

// The documented Node samples, run unchanged against the app. fetch is pointed at the in-process server instead of the network.
const viaApp = ((url: string, init: RequestInit) => env.app.request(url.replace(/^https?:\/\/[^/]+/, 'http://localhost'), { ...init, headers: { ...(init.headers as object), host: 'localhost' } })) as unknown as typeof fetch;

describe('documented Node samples', () => {
  it('enrol a student with class and parent, report problems, sign a person in and hand them over', async () => {
    const o = client(env.app);
    await o.post(`${A}/tenants`, { institution: 'Samples', name: 'Owner', email: 'o@samples.test', password: PW, timezone: 'Asia/Kolkata' });
    await o.post(`${A}/users`, { email: 'tia@samples.test', name: 'Tia Teacher', password: PW, roles: ['teacher'] });
    const secret = (await o.post(`${A}/api-keys`, { name: 'site', scopes: ['people:write', 'people:read', 'auth:login', 'sso:issue'] })).data.secret as string;
    const school = { base: 'https://school.example', key: secret };

    const bad = await enrolStudent(school, { name: 'X', studentId: 'S1', className: '6A' }, viaApp);
    assert.equal(bad.ok, false); assert.ok(bad.issues.length >= 1, 'the problems are listed');
    assert.equal((await env.db.query('select count(*)::int n from learners')).rows[0].n, 0, 'a bad row creates nothing');
    assert.equal((await enrolStudent(school, { name: 'Asha Rao', studentId: 'S1', className: '6A', parentName: 'Meera Rao', parentEmail: 'meera@samples.test', dryRun: true }, viaApp)).ok, true);
    assert.equal((await env.db.query('select count(*)::int n from learners')).rows[0].n, 0, 'a dry run creates nothing');
    const ok = await enrolStudent(school, { name: 'Asha Rao', studentId: 'S1', className: '6A', parentName: 'Meera Rao', parentEmail: 'meera@samples.test' }, viaApp);
    assert.equal(ok.ok, true); assert.equal(ok.newAccounts.length, 1);

    assert.equal((await signIn(school, { email: 'tia@samples.test', password: 'wrong wrong wrong' }, viaApp)).ok, false);
    const s = await signIn(school, { email: 'tia@samples.test', password: PW, next: '/timetable' }, viaApp);
    assert.equal(s.ok, true); assert.deepEqual(s.user.roles, ['teacher']); assert.match(s.appUrl, /\/api\/v1\/sso\/consume\?token=/);
    assert.match(await handOver(school, { email: 'meera@samples.test' }, viaApp), /\/api\/v1\/sso\/consume\?token=/);
    await assert.rejects(() => handOver(school, { email: 'nobody@samples.test' }, viaApp), /404/);
  });
});
