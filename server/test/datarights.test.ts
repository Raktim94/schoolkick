import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';
import { runScheduledErase } from '../src/modules/datarights.ts';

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

    assert.equal((await s.o.post(`/api/v1/learners/${s.learner}/leave`, { reason: 'Moved to Pune with the Rao family' })).status, 200);
    const req = await s.o.post('/api/v1/data-rights/deletion-requests', { learnerId: s.learner, requestedBy: 'Mother', reason: 'Left the area' });
    assert.equal(req.status, 201);
    assert.equal((await s.o.post(`/api/v1/data-rights/deletion-requests/${req.data.id}/decide`, { decision: 'approve' })).status, 400);
    const dd = await s.o.post(`/api/v1/data-rights/deletion-requests/${req.data.id}/decide`, { decision: 'approve', note: 'Verified by phone' });
    assert.equal(dd.status, 200);
    assert.equal((await s.o.post(`/api/v1/data-rights/deletion-requests/${req.data.id}/decide`, { decision: 'approve', note: 'again' })).status, 404);
    const after = (await s.o.get(`/api/v1/data-rights/learners/${s.learner}/export`)).data.data;
    assert.equal(after.learner.name, 'Erased learner');
    assert.equal(after.learner.externalId, null);
    assert.equal((await env.db.query('select left_on, left_reason from learners where id = $1', [s.learner])).rows[0].left_reason, null, 'the free-text reason for leaving is erased too');
    assert.equal(after.invoices.length, 1, 'financial records are kept');
  });
  it('also clears the free text held by exams, the hostel and activities', async () => {
    const s = await school('freetext');
    const u = (await env.db.query('select id, tenant_id from users where email = $1', ['o@freetext.test'])).rows[0];
    await env.db.query(`insert into hostel_outpasses (tenant_id, learner_id, leave_at, return_by, reason, created_by) values ($1,$2, now(), now() + interval '1 day', 'Hospital visit', $3)`, [u.tenant_id, s.learner, u.id]);
    await env.db.query(`insert into achievements (tenant_id, learner_id, title, achieved_on, created_by) values ($1,$2,'Asha Rao won the relay', current_date, $3)`, [u.tenant_id, s.learner, u.id]);
    const req = await s.o.post('/api/v1/data-rights/deletion-requests', { learnerId: s.learner, requestedBy: 'Mother' });
    assert.equal((await s.o.post(`/api/v1/data-rights/deletion-requests/${req.data.id}/decide`, { decision: 'approve', note: 'Verified' })).status, 200);
    const one = async (sql: string) => Object.values((await env.db.query(sql, [s.learner])).rows[0])[0];
    assert.equal(await one('select reason from hostel_outpasses where learner_id = $1'), '[Erased on request]');
    assert.equal(await one('select title from achievements where learner_id = $1'), '[Erased on request]');
  });
  it('erases staff notes and a guardian account used only for that learner, but keeps a shared guardian', async () => {
    const s = await school('guardians');
    const other = (await s.o.post('/api/v1/learners', { name: 'Brother', externalId: 'A2' })).data.id;
    await s.o.post('/api/v1/users', { email: 'solo@g.test', name: 'Solo Parent', password: PW, roles: ['guardian'] });
    await s.o.post('/api/v1/users', { email: 'both@g.test', name: 'Shared Parent', password: PW, roles: ['guardian'] });
    const tid = (await env.db.query('select tenant_id from users where email = $1', ['solo@g.test'])).rows[0].tenant_id;
    const uid = async (e: string) => (await env.db.query('select id from users where email = $1', [e])).rows[0].id;
    for (const [e, l] of [['solo@g.test', s.learner], ['both@g.test', s.learner], ['both@g.test', other]]) await env.db.query('insert into guardianships (tenant_id, user_id, learner_id) values ($1,$2,$3)', [tid, await uid(e), l]);
    const sess = client(env.app); await sess.post('/api/v1/auth/login', { email: 'solo@g.test', password: PW });
    await env.db.query(`insert into learner_notes (tenant_id, learner_id, category, body, actor_id) values ($1,$2,'pastoral','Private detail',$3)`, [tid, s.learner, await uid('o@guardians.test')]);
    const req = await s.o.post('/api/v1/data-rights/deletion-requests', { learnerId: s.learner, requestedBy: 'Mother' });
    assert.equal((await s.o.post(`/api/v1/data-rights/deletion-requests/${req.data.id}/decide`, { decision: 'approve', note: 'Verified' })).status, 200);
    assert.equal((await env.db.query('select body from learner_notes where learner_id = $1', [s.learner])).rows[0].body, '[Erased on request]');
    await assert.rejects(env.db.query(`update learner_notes set body = 'edited' where learner_id = $1`, [s.learner]));
    const solo = (await env.db.query('select name, active, email from users where id = $1', [await uid('solo@g.test').catch(() => null) ?? '00000000-0000-0000-0000-000000000000'])).rows;
    const erased = (await env.db.query(`select name, active from users where tenant_id = $1 and name = 'Erased guardian'`, [tid])).rows;
    assert.equal(erased.length, 1); assert.equal(erased[0].active, false);
    assert.equal((await env.db.query(`select active from users where email = 'both@g.test'`)).rows[0].active, true);
    assert.equal((await sess.get('/api/v1/guardian/learners')).status, 401);
    assert.equal(solo.length, 0);
  });
  it('runs a scheduled erase only for schools that opted in, and records it', async () => {
    const a = await school('auto-on'), b = await school('auto-off');
    await a.o.put('/api/v1/data-rights/retention', { dataType: 'visitors', keepDays: 30, autoErase: true });
    await b.o.put('/api/v1/data-rights/retention', { dataType: 'visitors', keepDays: 30 });
    assert.equal((await a.o.put('/api/v1/data-rights/retention', { dataType: 'financial', keepDays: 3650, autoErase: true })).status, 400);
    for (const e of ['o@auto-on.test', 'o@auto-off.test']) {
      const u = (await env.db.query('select id, tenant_id from users where email = $1', [e])).rows[0];
      await env.db.query(`insert into visitors (tenant_id, name, purpose, in_at, out_at, created_by) values ($1,'Old','x', now() - interval '90 days', now() - interval '89 days', $2)`, [u.tenant_id, u.id]);
    }
    assert.ok(await runScheduledErase(env.db) >= 1);
    const n = async (e: string) => (await env.db.query('select count(*)::int n from visitors v join users u on u.tenant_id = v.tenant_id where u.email = $1', [e])).rows[0].n;
    assert.equal(await n('o@auto-on.test'), 0); assert.equal(await n('o@auto-off.test'), 1);
    assert.equal(await runScheduledErase(env.db) >= 0, true);
    assert.equal((await a.o.get('/api/v1/data-rights/retention')).data.runs.filter((r: any) => !r.dryRun).length, 1, 'second run within a day is skipped');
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
