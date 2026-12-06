import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { buildApp } from '../src/app.ts';
import { deliverDue } from '../src/notify.ts';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
let app: ReturnType<typeof buildApp>;
const sent: { to: string; subject: string; text: string }[] = [];
let outage = false;
const mailer = { configured: true, send: async (to: string, subject: string, text: string) => { if (outage) throw new Error('provider down'); sent.push({ to, subject, text }); } };
before(async () => { env = await freshApp(); app = buildApp(env.db, { mailer, siteUrl: 'https://s.test', payments: { sandbox: true, webhookSecret: 'x' } }); });
after(async () => { await env.close(); });
const run = (now = new Date()) => deliverDue(env.db, mailer, 'https://s.test', now);

async function school(name: string) {
  const o = client(app);
  await o.post('/api/v1/tenants', { institution: name, name: 'Owner Person', email: `o@${name}.test`, password: PW, timezone: 'Asia/Kolkata' });
  const cls = (await o.post('/api/v1/classes', { name: '5A' })).data.id;
  const learner = (await o.post('/api/v1/learners', { name: 'Asha Rao', externalId: 'A1' })).data.id;
  await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: learner });
  await o.post('/api/v1/users', { email: `g@${name}.test`, name: 'Guardian One', password: PW, roles: ['guardian'] });
  await o.post(`/api/v1/learners/${learner}/guardians`, { email: `g@${name}.test` });
  return { o, cls, learner, mail: `g@${name}.test` };
}
const mark = (o: ReturnType<typeof client>, cls: string, learner: string, status: string, reason?: string) =>
  o.put(`/api/v1/classes/${cls}/attendance`, { marks: [{ learnerId: learner, status, ...(reason && { reason }) }] });

describe('notifications outbox', () => {
  it('queues with the change, delivers once, never leaks learner details, and ignores duplicate events', async () => {
    const s = await school('alpha');
    sent.length = 0;
    assert.equal((await mark(s.o, s.cls, s.learner, 'absent')).status, 200);
    assert.deepEqual(await run(), { sent: 1, failed: 0, skipped: 0, deferred: 0 });
    assert.equal(sent[0]!.to, s.mail);
    assert.ok(!/Asha|Rao|absent/i.test(sent[0]!.subject + sent[0]!.text), 'no learner name or status in the email');
    await mark(s.o, s.cls, s.learner, 'absent');                      // unchanged: no event
    assert.equal((await run()).sent, 0);
    // a correction is a new event, and re-running the worker does not resend it
    await mark(s.o, s.cls, s.learner, 'present', 'marked wrong learner');
    assert.equal((await run()).sent, 1); assert.equal((await run()).sent, 0);
    const list = (await s.o.get('/api/v1/notifications')).data;
    assert.equal(list.counts.sent, 2);
    assert.ok(!JSON.stringify(list).includes('text'));
  });
  it('retries with backoff during a provider outage, then dead-letters, and staff can retry', async () => {
    const s = await school('beta');
    outage = true;
    await mark(s.o, s.cls, s.learner, 'absent');
    let t = Date.now();
    for (let i = 0; i < 5; i++) { assert.equal((await run(new Date(t))).failed, 1); t += 17 * 60_000; }
    const dead = (await s.o.get('/api/v1/notifications?status=dead')).data.notifications;
    assert.equal(dead.length, 1); assert.equal(dead[0].attempts, 5); assert.match(dead[0].lastError, /provider down/);
    assert.equal((await run(new Date(t))).failed, 0, 'dead rows are not retried automatically');
    outage = false;
    assert.equal((await s.o.post(`/api/v1/notifications/${dead[0].id}/retry`)).status, 200);
    assert.equal((await run(new Date(t + 60_000))).sent, 1);
  });
  it('sends nothing when the request rolls back, and honours changed guardian access and preferences', async () => {
    const s = await school('gamma');
    sent.length = 0;
    // a failing batch (second mark invalid) must leave no notification behind
    const r = await s.o.put(`/api/v1/classes/${s.cls}/attendance`, { marks: [{ learnerId: s.learner, status: 'absent' }, { learnerId: s.learner, status: 'nonsense' }] });
    assert.equal(r.status, 400);
    assert.equal((await run()).sent, 0);
    // guardian unlinked after the event is queued: skipped
    await mark(s.o, s.cls, s.learner, 'absent');
    await env.db.query('delete from guardianships where learner_id = $1', [s.learner]);
    assert.deepEqual(await run(), { sent: 0, failed: 0, skipped: 1, deferred: 0 });
    // preference off: skipped; quiet hours: deferred then sent
    await env.db.query('insert into guardianships (tenant_id, user_id, learner_id) select tenant_id, id, $1 from users where email = $2', [s.learner, s.mail]);
    const g = client(app); await g.post('/api/v1/auth/login', { email: s.mail, password: PW });
    await g.put('/api/v1/me/notification-preferences', { emailEnabled: true, quietStart: '22:00', quietEnd: '07:00' });
    await mark(s.o, s.cls, s.learner, 'late', 'actually late');
    const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const night = new Date(`${day}T18:00:00Z`); // 23:30 in Asia/Kolkata, after the rows exist
    assert.equal((await run(night)).deferred, 1);
    assert.equal((await run(new Date(night.getTime() + 8 * 3_600_000))).sent, 1); // 07:30 local
    await g.put('/api/v1/me/notification-preferences', { emailEnabled: false });
    await mark(s.o, s.cls, s.learner, 'absent', 'back to absent');
    assert.equal((await run()).skipped, 1);
    assert.equal((await g.put('/api/v1/me/notification-preferences', { quietStart: '22:00' })).status, 400);
  });
  it('previews templates and keeps notification status away from guardians and other schools', async () => {
    const s = await school('delta'), other = await school('epsilon');
    const t = (await s.o.get('/api/v1/notifications/templates')).data.templates;
    assert.ok(t.length >= 4 && t.every((x: any) => x.subject.startsWith('delta')));
    const g = client(app); await g.post('/api/v1/auth/login', { email: s.mail, password: PW });
    assert.equal((await g.get('/api/v1/notifications')).status, 403);
    await mark(other.o, other.cls, other.learner, 'absent');
    assert.equal((await s.o.get('/api/v1/notifications')).data.notifications.length, 0);
  });
  it('queues fee reminders only for unpaid overdue invoices, once per day', async () => {
    const s = await school('zeta');
    sent.length = 0;
    const mk = async (dueDate: string) => (await s.o.post('/api/v1/fees/invoices', { learnerId: s.learner, description: 'Fee', kind: 'tuition', amountMinor: 1000, dueDate })).data.id;
    await mk('2020-01-01'); const voided = await mk('2020-01-02'); await mk('2999-01-01');
    assert.equal((await s.o.post(`/api/v1/fees/invoices/${voided}/void`, { reason: 'duplicate invoice' })).status, 200);
    const r1 = (await s.o.post('/api/v1/notifications/fee-reminders')).data;
    assert.deepEqual(r1, { invoices: 1, queued: 1 });
    assert.equal((await s.o.post('/api/v1/notifications/fee-reminders')).data.queued, 0);
    await run();
    assert.equal(sent.filter((m) => m.to === s.mail).length, 1);
  });
});
