import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

async function school(name: string) {
  const o = client(env.app);
  await o.post('/api/v1/tenants', { institution: name, name: 'Owner', email: `o@${name}.test`, password: PW, timezone: 'Asia/Kolkata' });
  const learner = (await o.post('/api/v1/learners', { name: 'Asha Rao', externalId: 'A1' })).data.id;
  return { o, learner };
}

describe('data rights', () => {
  it('dry-runs before erasing old records, never touches recent ones, and audits both', async () => {
    const s = await school('erase');
    assert.equal((await s.o.put('/api/v1/data-rights/retention', { dataType: 'visitors', keepDays: 5 })).status, 400);
    assert.equal((await s.o.put('/api/v1/data-rights/retention', { dataType: 'visitors', keepDays: 90 })).status, 200);
    const uid = (await env.db.query('select id, tenant_id from users where email = $1', ['o@erase.test'])).rows[0];
    await env.db.query(`insert into visitors (tenant_id, name, purpose, in_at, out_at, created_by) values ($1,'Ancient','x', now() - interval '200 days', now() - interval '199 days', $2),
                                                                  ($1,'Recent','x', now() - interval '3 days', now() - interval '3 days', $2)`, [uid.tenant_id, uid.id]);
    const dry = await s.o.post('/api/v1/data-rights/erase', {});
    assert.equal(dry.data.dryRun, true);
    assert.equal(dry.data.counts.visitors, 1);
    assert.equal((await env.db.query('select count(*)::int n from visitors where tenant_id = $1', [uid.tenant_id])).rows[0].n >= 2, true);
    const real = await s.o.post('/api/v1/data-rights/erase', { dryRun: false });
    assert.equal(real.data.counts.visitors, 1);
    const left = (await env.db.query('select name from visitors where tenant_id = $1', [uid.tenant_id])).rows.map((r: any) => r.name);
    assert.ok(left.includes('Recent') && !left.includes('Ancient'));
    const runs = (await s.o.get('/api/v1/data-rights/retention')).data.runs;
    assert.equal(runs.length, 2);
  });
  it('exports one learner, keeps a consent history, and anonymises on approved deletion while keeping invoices', async () => {
    const s = await school('subject');
    const inv = await s.o.post('/api/v1/fees/invoices', { learnerId: s.learner, kind: 'tuition', description: 'Term 1', currency: 'INR', amountMinor: 500000, dueDate: '2027-01-10' });
    const exp = await s.o.get(`/api/v1/data-rights/learners/${s.learner}/export`);
    assert.equal(exp.status, 200);
    assert.equal(exp.data.data.learner.name, 'Asha Rao');
    assert.equal(inv.status, 201);
    assert.equal(exp.data.data.invoices.length, 1);

    assert.equal((await s.o.post('/api/v1/data-rights/consents', { learnerId: s.learner, purpose: 'photos', granted: true, givenBy: 'Mother' })).status, 201);
    assert.equal((await s.o.post('/api/v1/data-rights/consents', { learnerId: s.learner, purpose: 'photos', granted: false, givenBy: 'Mother', note: 'Withdrawn' })).status, 201);
    const reg = (await s.o.get('/api/v1/data-rights/consents')).data.consents;
    assert.equal(reg.length, 1); assert.equal(reg[0].granted, false);

    const req = await s.o.post('/api/v1/data-rights/deletion-requests', { learnerId: s.learner, requestedBy: 'Mother', reason: 'Left the area' });
    assert.equal(req.status, 201);
    assert.equal((await s.o.post(`/api/v1/data-rights/deletion-requests/${req.data.id}/decide`, { decision: 'approve' })).status, 400);
    const dd = await s.o.post(`/api/v1/data-rights/deletion-requests/${req.data.id}/decide`, { decision: 'approve', note: 'Verified by phone' });
    assert.equal(dd.status, 200);
    assert.equal((await s.o.post(`/api/v1/data-rights/deletion-requests/${req.data.id}/decide`, { decision: 'approve', note: 'again' })).status, 404);
    const after = (await s.o.get(`/api/v1/data-rights/learners/${s.learner}/export`)).data.data;
    assert.equal(after.learner.name, 'Erased learner');
    assert.equal(after.learner.externalId, null);
    assert.equal(after.invoices.length, 1, 'financial records are kept');
  });
  it('keeps one school’s data rights away from another and from teachers', async () => {
    const a = await school('iso-a'), b = await school('iso-b');
    assert.equal((await b.o.get(`/api/v1/data-rights/learners/${a.learner}/export`)).status, 404);
    await a.o.post('/api/v1/users', { email: 't@iso-a.test', name: 'Teach', password: PW, roles: ['teacher'] });
    const t = client(env.app); await t.post('/api/v1/auth/login', { email: 't@iso-a.test', password: PW });
    assert.equal((await t.get('/api/v1/data-rights/consents')).status, 403);
    assert.equal((await t.get(`/api/v1/data-rights/learners/${a.learner}/export`)).status, 403);
  });
});
