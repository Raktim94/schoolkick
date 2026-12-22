import { sendDueReportReminders } from '../src/modules/reports.ts';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('reports', () => {
  it('lists defaulters with ageing, attendance below threshold, csv without formula injection, saved reports and role limits', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Report School', name: 'Owner', email: 'o@r.test', password: PW, timezone: 'Asia/Kolkata', currency: 'INR' });
    const cls = (await o.post('/api/v1/classes', { name: '4A' })).data.id;
    const a = (await o.post('/api/v1/learners', { name: '=cmd|calc', externalId: 'A' })).data.id, b = (await o.post('/api/v1/learners', { name: 'Ben', externalId: 'B' })).data.id;
    for (const l of [a, b]) await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: l });
    const old = (await o.post('/api/v1/fees/invoices', { learnerId: a, description: 'Fee', kind: 'tuition', amountMinor: 10000, dueDate: '2020-01-01' })).data.id;
    await o.post('/api/v1/fees/invoices', { learnerId: b, description: 'Fee', kind: 'tuition', amountMinor: 5000, dueDate: '2999-01-01' });
    await o.post(`/api/v1/fees/invoices/${old}/payments/manual`, { amountMinor: 4000, method: 'cash', reference: 'RCPT-1' });

    const d = (await o.get('/api/v1/reports/run/defaulters')).data;
    assert.equal(d.rows.length, 1); assert.equal(d.rows[0][4], 6000, 'only the unpaid part is due'); assert.equal(d.rows[0][7], '61+');
    const csv = await o.bytes('/api/v1/reports/run/defaulters?format=csv');
    assert.match(csv.type ?? '', /text\/csv/); assert.match(csv.body.toString(), /"'=cmd\|calc"/, 'formula neutralised');

    await o.put(`/api/v1/classes/${cls}/attendance`, { marks: [{ learnerId: a, status: 'present' }, { learnerId: b, status: 'absent' }] });
    const at = (await o.get('/api/v1/reports/run/attendance')).data.rows;
    assert.deepEqual(at.map((r: any) => [r[1], r[5], r[6]]), [['Ben', 0, 'yes'], ['=cmd|calc', 100, 'no']]);

    assert.equal((await o.post('/api/v1/reports/saved', { name: 'Overdue 30+', kind: 'defaulters', params: { minDays: 30 } })).status, 201);
    assert.equal((await o.post('/api/v1/reports/saved', { name: 'Overdue 30+', kind: 'defaulters' })).status, 409);
    const sv = (await o.get('/api/v1/reports/saved')).data.reports[0].id;
    assert.equal((await o.post(`/api/v1/reports/saved/${sv}/schedule`, { schedule: 'daily' })).status, 400);
    assert.equal((await o.post(`/api/v1/reports/saved/${sv}/schedule`, { schedule: 'weekly' })).status, 200);
    assert.equal(await sendDueReportReminders(env.db), 1);
    assert.equal(await sendDueReportReminders(env.db), 0, 'not again until the next week');
    const note = (await env.db.query(`select template from notifications where template = 'report_ready'`)).rows;
    assert.equal(note.length, 1, 'a notice only; no report content is queued');
    assert.equal((await o.post('/api/v1/reports/saved', { name: 'Evil', kind: 'drop table' })).status, 400, 'only allow-listed kinds');
    const saved = (await o.get('/api/v1/reports/saved')).data.reports[0];
    assert.equal((await o.get(`/api/v1/reports/saved/${saved.id}/run`)).data.rows.length, 1);
    assert.match((await o.bytes('/api/v1/reports/learner-register.csv')).body.toString(), /student_id/);
    assert.equal((await o.get('/api/v1/audit')).data.events.some((e: any) => e.action === 'report.learner_register'), true, 'register downloads are audited');

    // Role limits: a registrar can run attendance but not defaulters; a teacher can run none.
    await o.post('/api/v1/users', { email: 'r@r.test', name: 'Reg', password: PW, roles: ['registrar'] }); await o.post('/api/v1/users', { email: 't@r.test', name: 'Tea', password: PW, roles: ['teacher'] });
    const r = client(env.app); await r.post('/api/v1/auth/login', { email: 'r@r.test', password: PW });
    assert.equal((await r.get('/api/v1/reports/run/attendance')).status, 200); assert.equal((await r.get('/api/v1/reports/run/defaulters')).status, 403);
    assert.equal((await r.get('/api/v1/reports/saved')).data.reports.length, 0, 'saved defaulters report is hidden from a registrar');
    const t = client(env.app); await t.post('/api/v1/auth/login', { email: 't@r.test', password: PW });
    assert.equal((await t.get('/api/v1/reports/run/attendance')).status, 403);
  });
});
