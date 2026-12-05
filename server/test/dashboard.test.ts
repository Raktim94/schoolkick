import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('dashboards', () => {
  it('gives each role only its own figures, and the numbers match the records', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Dash School', name: 'Owner Person', email: 'o@d.test', password: PW, timezone: 'Asia/Kolkata' });
    const mk = async (mail: string, roles: string[]) => { await o.post('/api/v1/users', { email: mail, name: 'Person ' + mail, password: PW, roles }); const c = client(env.app); await c.post('/api/v1/auth/login', { email: mail, password: PW }); return c; };
    const fin = await mk('f@d.test', ['finance']), reg = await mk('r@d.test', ['registrar']), teacher = await mk('t@d.test', ['teacher']), par = await mk('g@d.test', ['guardian']);
    const cls = (await o.post('/api/v1/classes', { name: '5A' })).data.id;
    const users = (await o.get('/api/v1/users')).data.users as any[];
    await o.post(`/api/v1/classes/${cls}/teachers`, { userId: users.find((u) => u.email === 't@d.test').id });
    const kid = (await o.post('/api/v1/learners', { name: 'Asha Demo', externalId: 'A' })).data.id;
    await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: kid });
    await o.post('/api/v1/fees/invoices', { learnerId: kid, description: 'Old', kind: 'tuition', amountMinor: 2500, dueDate: '2020-01-01' });
    const inv = (await o.post('/api/v1/fees/invoices', { learnerId: kid, description: 'Old 2', kind: 'tuition', amountMinor: 1000, dueDate: '2020-01-02' })).data.id;
    await o.post(`/api/v1/fees/invoices/${inv}/payments/manual`, { method: 'cash', amountMinor: 400, reference: 'CASH-1' });

    const s = (await o.get('/api/v1/dashboard/summary')).data;
    assert.equal(s.money.overdueCount, 2); assert.equal(s.money.overdueMinor, 2500 + 600); assert.equal(s.money.collectedToday, 400);
    assert.ok(s.setup.some((x: any) => x.key === 'year'), 'a fresh school is told to create a year');
    assert.equal(s.alerts.emailConfigured, false);
    const f = (await fin.get('/api/v1/dashboard/summary')).data;
    assert.ok(f.money && !f.approvals, 'finance sees money, not admissions or marks');
    const r = (await reg.get('/api/v1/dashboard/summary')).data;
    assert.ok(r.approvals && !r.money, 'registrar sees approvals, not money');
    assert.equal((await teacher.get('/api/v1/dashboard/summary')).status, 403);
    assert.equal((await par.get('/api/v1/dashboard/summary')).status, 403);
    const t = (await teacher.get('/api/v1/dashboard/teacher')).data;
    assert.equal(t.unmarked.length, 1); assert.equal(t.classes[0].name, '5A');
    assert.equal((await par.get('/api/v1/dashboard/teacher')).status, 403);
  });
});
