import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('tenant export', () => {
  it('exports only the owner’s institution, without secrets, and audits the download', async () => {
    const a = client(env.app), b = client(env.app);
    const s = await a.post('/api/v1/tenants', { institution: 'Export A', name: 'Owner A', email: 'a@x.test', password: PW }); assert.equal(s.status, 201, JSON.stringify(s.data));
    await b.post('/api/v1/tenants', { institution: 'Export B', name: 'Owner B', email: 'b@x.test', password: PW });
    await a.post('/api/v1/learners', { name: 'Asha A', externalId: 'EA' });
    await b.post('/api/v1/learners', { name: 'Ben B', externalId: 'EB' });
    const r = await a.get('/api/v1/export');
    assert.equal(r.status, 200);
    assert.equal(r.data.schemaVersion, 1);
    assert.deepEqual(r.data.data.learners.map((l: any) => l.name), ['Asha A']);
    assert.equal(r.data.tenant.name, 'Export A');
    assert.ok(!JSON.stringify(r.data).includes('pw_hash') && !JSON.stringify(r.data).includes('scrypt$'));
    assert.match(r.headers.get('content-disposition') ?? '', /attachment/);
    const again = await a.get('/api/v1/export');
    assert.ok(again.data.data.audit_events.some((e: any) => e.action === 'export.download'));
  });
  it('is owner-only', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Export C', name: 'Owner C', email: 'c@x.test', password: PW });
    await o.post('/api/v1/users', { email: 'reg@x.test', name: 'Reg', password: PW, roles: ['registrar'] });
    const reg = client(env.app);
    await reg.post('/api/v1/auth/login', { email: 'reg@x.test', password: PW });
    assert.equal((await reg.get('/api/v1/export')).status, 403);
    assert.equal((await client(env.app).get('/api/v1/export')).status, 401);
  });
});
