import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { buildApp } from '../src/app.ts';
import { checkTotp, totpAt } from '../src/totp.ts';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
const sent: { to: string; text: string }[] = [];
let app: ReturnType<typeof buildApp>;
before(async () => {
  env = await freshApp();
  app = buildApp(env.db, { mailer: { configured: true, send: async (to, _s, text) => { sent.push({ to, text }); } }, siteUrl: 'https://school.test', payments: { sandbox: true, webhookSecret: 'x' } });
});
after(async () => { await env.close(); });

const signup = async (inst: string, mail: string) => {
  const c = client(app);
  assert.equal((await c.post('/api/v1/tenants', { institution: inst, name: 'Owner Person', email: mail, password: PW })).status, 201);
  return c;
};
const login = async (mail: string, pw = PW, code?: string) => { const c = client(app); const r = await c.post('/api/v1/auth/login', { email: mail, password: pw, ...(code && { code }) }); return { c, r }; };

describe('TOTP', () => {
  it('matches the RFC 6238 test vector and refuses replays', () => {
    // RFC 6238 uses ASCII "12345678901234567890" = base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ; SHA-1 at t=59 gives 94287082, i.e. 287082 for 6 digits
    assert.equal(totpAt('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000), '287082');
    const step = checkTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', '287082', 0, 59_000);
    assert.equal(step, 1);
    assert.equal(checkTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', '287082', step!, 59_000), null);
  });
});

describe('password reset', () => {
  it('answers identically for known and unknown emails, and the token works exactly once', async () => {
    await signup('Reset School', 'owner@reset.test');
    const known = await client(app).post('/api/v1/auth/password/forgot', { email: 'owner@reset.test' });
    const unknown = await client(app).post('/api/v1/auth/password/forgot', { email: 'nobody@reset.test' });
    assert.deepEqual(known.data, unknown.data);
    assert.equal(sent.length, 1);
    const token = /reset=([\w-]+)/.exec(sent[0]!.text)![1]!;
    assert.match(sent[0]!.text, /https:\/\/school\.test\/app\/\?reset=/);
    const { c: other } = await login('owner@reset.test');          // a live session that the reset must kill
    assert.equal((await other.get('/api/v1/classes')).status, 200);
    assert.equal((await client(app).post('/api/v1/auth/password/reset', { token, password: 'brand new passphrase' })).status, 200);
    assert.equal((await other.get('/api/v1/classes')).status, 401);
    assert.equal((await client(app).post('/api/v1/auth/password/reset', { token, password: 'another new passphrase' })).status, 400); // replay
    assert.equal((await login('owner@reset.test')).r.status, 401);
    assert.equal((await login('owner@reset.test', 'brand new passphrase')).r.status, 200);
  });
  it('rejects an expired token and a newer link voids the older one', async () => {
    sent.length = 0;
    await client(app).post('/api/v1/auth/password/forgot', { email: 'owner@reset.test' });
    await client(app).post('/api/v1/auth/password/forgot', { email: 'owner@reset.test' });
    const [t1, t2] = sent.map((m) => /reset=([\w-]+)/.exec(m.text)![1]!);
    assert.equal((await client(app).post('/api/v1/auth/password/reset', { token: t1, password: 'x'.repeat(12) })).status, 400);
    await env.db.query(`update password_resets set expires_at = now() - interval '1 minute'`);
    assert.equal((await client(app).post('/api/v1/auth/password/reset', { token: t2, password: 'x'.repeat(12) })).status, 400);
  });
});

describe('sessions and two-step sign-in', () => {
  it('lists, revokes one, revokes all', async () => {
    await signup('Session School', 'owner@sess.test');
    const a = (await login('owner@sess.test')).c, b = (await login('owner@sess.test')).c;
    const list = (await a.get('/api/v1/auth/sessions')).data.sessions;
    assert.ok(list.length >= 2 && list.filter((s: any) => s.current).length === 1);
    const other = list.find((s: any) => !s.current);
    assert.equal((await a.post(`/api/v1/auth/sessions/${other.id}/revoke`)).status, 200);
    assert.equal((await a.get('/api/v1/auth/sessions')).data.sessions.length, list.length - 1);
    assert.equal((await a.post('/api/v1/auth/sessions/revoke-all')).status, 200);
    assert.equal((await a.get('/api/v1/auth/sessions')).status, 401);
    void b;
  });
  it('requires a code once enrolled, burns recovery codes, and the owner can reset a lost factor', async () => {
    const o = await signup('Mfa School', 'owner@mfa.test');
    await o.post('/api/v1/users', { email: 'reg@mfa.test', name: 'Registrar One', password: PW, roles: ['registrar'] });
    const reg = (await login('reg@mfa.test')).c;
    const begin = await reg.post('/api/v1/auth/mfa/begin');
    assert.match(begin.data.otpauthUri, /^otpauth:\/\/totp\//);
    assert.equal((await reg.post('/api/v1/auth/mfa/confirm', { code: '000000' })).status, 400);
    const code = totpAt(begin.data.secret);
    const done = await reg.post('/api/v1/auth/mfa/confirm', { code });
    assert.equal(done.status, 200);
    assert.equal(done.data.recoveryCodes.length, 10);
    // password alone is no longer enough
    const nopw = await login('reg@mfa.test');
    assert.equal(nopw.r.status, 401); assert.equal(nopw.r.data.error.code, 'mfa_required');
    assert.equal((await login('reg@mfa.test', PW, '123456')).r.status, 401);
    assert.equal((await login('reg@mfa.test', PW, code)).r.status, 401);        // same code again: replay refused
    const rc = done.data.recoveryCodes[0];
    assert.equal((await login('reg@mfa.test', PW, rc)).r.status, 200);
    assert.equal((await login('reg@mfa.test', PW, rc)).r.status, 401);          // single use
    // lost phone and codes: owner resets it, after which password alone works
    const id = ((await o.get('/api/v1/users')).data.users as any[]).find((u) => u.email === 'reg@mfa.test').id;
    assert.equal((await reg.post(`/api/v1/users/${id}/mfa/reset`)).status, 403);
    assert.equal((await o.post(`/api/v1/users/${id}/mfa/reset`)).status, 200);
    assert.equal((await login('reg@mfa.test')).r.status, 200);
  });
  it('changing the password signs out other devices; wrong current password is refused', async () => {
    await signup('Pw School', 'owner@pw.test');
    const a = (await login('owner@pw.test')).c, b = (await login('owner@pw.test')).c;
    assert.equal((await a.post('/api/v1/auth/password/change', { current: 'wrong wrong wrong', next: 'a brand new passphrase' })).status, 403);
    assert.equal((await a.post('/api/v1/auth/password/change', { current: PW, next: 'a brand new passphrase' })).status, 200);
    assert.equal((await b.get('/api/v1/auth/sessions')).status, 401);
    assert.equal((await a.get('/api/v1/auth/sessions')).status, 200);
  });
  it('REQUIRE_STAFF_MFA blocks staff without a second factor until they enrol', async () => {
    const strict = buildApp(env.db, { requireStaffMfa: true, payments: { sandbox: true, webhookSecret: 'x' } });
    const c = client(strict);
    await c.post('/api/v1/tenants', { institution: 'Strict School', name: 'Owner Person', email: 'owner@strict.test', password: PW });
    const r = await c.get('/api/v1/classes');
    assert.equal(r.status, 403); assert.equal(r.data.error.code, 'mfa_setup_required');
    assert.equal((await c.post('/api/v1/auth/mfa/begin')).status, 200);        // security endpoints stay reachable
    assert.equal((await c.get('/api/v1/session')).data.me.mfaSetupRequired, true);
  });
});

describe('institution selection at sign-in', () => {
  it('asks which institution when the same email and password exist in two, never mixes roles, and ignores inactive memberships', async () => {
    const a = client(app), b = client(app);
    await a.post('/api/v1/tenants', { institution: 'North School', name: 'Owner North', email: 'multi@x.test', password: PW });
    await b.post('/api/v1/tenants', { institution: 'South School', name: 'Owner South', email: 'multi@x.test', password: PW });
    const ids = (await env.db.query(`select id, name from tenants where name in ('North School','South School')`)).rows;
    const north = ids.find((t: any) => t.name === 'North School').id, south = ids.find((t: any) => t.name === 'South School').id;
    const first = await login('multi@x.test');
    assert.equal(first.r.status, 409); assert.equal(first.r.data.error.code, 'choose_institution');
    assert.deepEqual(first.r.data.error.institutions.map((i: any) => i.name).sort(), ['North School', 'South School']);
    for (const [id, name] of [[north, 'North School'], [south, 'South School']]) {
      const c = client(app);
      assert.equal((await c.post('/api/v1/auth/login', { email: 'multi@x.test', password: PW, institutionId: id })).status, 200);
      assert.equal((await c.get('/api/v1/session')).data.me.institution, name);
    }
    // wrong password reveals nothing about institutions
    const wrong = await login('multi@x.test', 'wrong wrong wrong');
    assert.equal(wrong.r.status, 401); assert.equal(wrong.r.data.error.institutions, undefined);
    // an institution id the account does not belong to behaves like a bad password
    assert.equal((await client(app).post('/api/v1/auth/login', { email: 'multi@x.test', password: PW, institutionId: '00000000-0000-0000-0000-000000000000' })).status, 401);
    // different passwords: each password opens only its own institution, no chooser
    await a.post('/api/v1/auth/password/change', { current: PW, next: 'a different passphrase' });
    const solo = await login('multi@x.test', 'a different passphrase');
    assert.equal(solo.r.status, 200); assert.equal((await solo.c.get('/api/v1/session')).data.me.institution, 'North School');
    // an inactive membership is not offered
    await env.db.query(`update users set active = false where email = 'multi@x.test' and tenant_id = $1`, [north]);
    const only = await login('multi@x.test');
    assert.equal(only.r.status, 200); assert.equal((await only.c.get('/api/v1/session')).data.me.institution, 'South School');
  });
});
