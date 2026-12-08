import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

// Regressions found in the 2026-12-08 audit: two staff recording cash at the same moment could both pass the
// "outstanding balance" check, and staff could register a learner from another school for an exam.
const PW = 'correct horse battery';
type Cl = ReturnType<typeof client>;
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

const mk = async (owner: Cl, mail: string, roles: string[]) => {
  assert.equal((await owner.post('/api/v1/users', { email: mail, name: 'U ' + mail.split('@')[0], password: PW, roles })).status, 201);
  const c = client(env.app);
  assert.equal((await c.post('/api/v1/auth/login', { email: mail, password: PW })).status, 200);
  return c;
};

describe('money and cross-school integrity', () => {
  it('two simultaneous cash payments for the same balance cannot both be recorded', async () => {
    const owner = client(env.app);
    assert.equal((await owner.post('/api/v1/tenants', { institution: 'Race School', name: 'Owner', email: 'o@race.test', password: PW, timezone: 'Asia/Kolkata' })).status, 201);
    const fin1 = await mk(owner, 'fin1@race.test', ['finance']);
    const fin2 = await mk(owner, 'fin2@race.test', ['finance']);
    const learnerId = (await owner.post('/api/v1/learners', { name: 'Race Learner', externalId: 'R-1' })).data.id;
    const invoiceId = (await fin1.post('/api/v1/fees/invoices', { learnerId, description: 'Tuition', kind: 'tuition', amountMinor: 100000, dueDate: '2999-01-01' })).data.id;

    const pay = (c: Cl, reference: string) => c.post(`/api/v1/fees/invoices/${invoiceId}/payments/manual`, { method: 'cash', amountMinor: 100000, reference });
    const results = await Promise.all([pay(fin1, 'Counter 1'), pay(fin2, 'Counter 2'), pay(fin1, 'Counter 1 again')]);
    const codes = results.map((r) => r.status).sort();    assert.deepEqual(codes, [201, 409, 409], 'exactly one payment may take the whole balance');

    const invoice = (await fin1.get('/api/v1/fees/invoices')).data.invoices.find((i: any) => i.id === invoiceId);
    assert.equal(invoice.paidMinor, 100000);
  });

  it('staff cannot register a learner from another school for an exam', async () => {
    const ownerA = client(env.app);
    assert.equal((await ownerA.post('/api/v1/tenants', { institution: 'School A', name: 'Owner A', email: 'a@xs.test', password: PW, timezone: 'Asia/Kolkata' })).status, 201);
    const registrarA = await mk(ownerA, 'reg@xs.test', ['registrar']);
    const ownerB = client(env.app);
    assert.equal((await ownerB.post('/api/v1/tenants', { institution: 'School B', name: 'Owner B', email: 'b@xs.test', password: PW, timezone: 'Asia/Kolkata' })).status, 201);
    const learnerB = (await ownerB.post('/api/v1/learners', { name: 'Only In B', externalId: 'XB-1' })).data.id;

    const today = new Date().toISOString().slice(0, 10);
    const shift = (n: number) => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
    const exam = (await registrarA.post('/api/v1/exams', { name: 'Prelims', subjects: ['Maths'], feeBaseMinor: 50000, feePerSubjectMinor: 0, lateFeeMinor: 0, opensOn: shift(-5), closesOn: shift(5), lateClosesOn: shift(10), examDate: shift(30) })).data.id;

    const res = await registrarA.post(`/api/v1/exams/${exam}/register`, { learnerId: learnerB, subjects: ['Maths'] });
    assert.equal(res.status, 404);
    assert.equal(res.data.error.code, 'not_found');
    assert.equal((await registrarA.get('/api/v1/exams')).data.exams.find((e: any) => e.id === exam).registered, 0);
  });
});

describe('automatic fee reminders', () => {
  it('reminds guardians of overdue balances once a day, after 08:00 school time, and only when the owner switched it on', async () => {
    const { runAutoFeeReminders } = await import('../src/modules/fees.ts');
    const owner = client(env.app);
    assert.equal((await owner.post('/api/v1/tenants', { institution: 'Reminder School', name: 'Owner', email: 'o@rem.test', password: PW, timezone: 'Asia/Kolkata' })).status, 201);
    const fin = await mk(owner, 'fin@rem.test', ['finance']);
    await mk(owner, 'parent@rem.test', ['guardian']);
    const learnerId = (await owner.post('/api/v1/learners', { name: 'Rem Learner', externalId: 'M-1' })).data.id;
    assert.equal((await owner.post(`/api/v1/learners/${learnerId}/guardians`, { email: 'parent@rem.test' })).status, 201);
    await fin.post('/api/v1/fees/invoices', { learnerId, description: 'Late fee', kind: 'tuition', amountMinor: 50000, dueDate: '2000-01-01' });

    const morning = new Date('2026-12-08T04:00:00Z'); // 09:30 in Asia/Kolkata
    const nextDay = new Date('2026-12-09T04:00:00Z');
    const early = new Date('2026-12-08T01:00:00Z'); // 06:30 in Asia/Kolkata
    // Off by default: nothing is sent, even at 09:30.
    assert.equal(await runAutoFeeReminders(env.db, morning), 0);
    assert.equal((await owner.get('/api/v1/fees/settings')).data.autoFeeReminders, false);
    // Owner switches it on.
    const put = await owner.put('/api/v1/fees/settings', { upiId: null, upiName: null, autoFeeReminders: true });
    assert.equal(put.status, 200);
    assert.equal(put.data.autoFeeReminders, true);
    // Before 08:00 it waits; at 09:30 it runs once; a second run the same day does nothing.
    assert.equal(await runAutoFeeReminders(env.db, early), 0);
    assert.equal(await runAutoFeeReminders(env.db, morning), 1);
    assert.equal(await runAutoFeeReminders(env.db, morning), 0);
    // The next school day it runs again.
    assert.equal(await runAutoFeeReminders(env.db, nextDay), 1);
    const queued = (await env.db.query("select count(*)::int as n from notifications where template = 'fee_reminder'")).rows[0].n;
    assert.equal(queued, 2, 'one reminder per guardian per day');
  });
});

describe('provider events cannot break the books', () => {
  it('a failure reported after a partial refund keeps the invoice at its true paid amount, never negative', async () => {
    const { applyProviderEvent } = await import('../src/fees/payments.ts');
    const { scoped } = await import('../src/db.ts');
    const owner = client(env.app);
    assert.equal((await owner.post('/api/v1/tenants', { institution: 'Event School', name: 'Owner', email: 'o@ev.test', password: PW, timezone: 'Asia/Kolkata' })).status, 201);
    const fin = await mk(owner, 'fin@ev.test', ['finance']);
    const learnerId = (await owner.post('/api/v1/learners', { name: 'Ev Learner', externalId: 'E-1' })).data.id;
    const invoiceId = (await fin.post('/api/v1/fees/invoices', { learnerId, description: 'Tuition', kind: 'tuition', amountMinor: 10000, dueDate: '2999-01-01' })).data.id;
    const paymentId = (await fin.post(`/api/v1/fees/invoices/${invoiceId}/payments/manual`, { method: 'cash', amountMinor: 10000, reference: 'Counter 9' })).data.paymentId;
    const req = await fin.post(`/api/v1/fees/payments/${paymentId}/refund`, { amountMinor: 2000, reason: 'Overcharged for books' });
    assert.equal(req.status, 201);
    assert.equal((await owner.post(`/api/v1/fees/refunds/${req.data.id}/decide`, { decision: 'approved', note: 'Checked against receipt' })).status, 200);
    const paidBefore = (await fin.get('/api/v1/fees/invoices')).data.invoices.find((i: any) => i.id === invoiceId).paidMinor;
    assert.equal(paidBefore, 8000);

    const tenantId = (await env.db.query('select tenant_id from payments where id = $1', [paymentId])).rows[0].tenant_id;
    await scoped(env.db, tenantId, async (q) => {
      const pay = (await q.query('select * from payments where id = $1', [paymentId])).rows[0];
      return applyProviderEvent(q, pay, { id: 'evt_neg_1', type: 'failed' });
    });
    const paidAfter = (await fin.get('/api/v1/fees/invoices')).data.invoices.find((i: any) => i.id === invoiceId).paidMinor;
    assert.equal(paidAfter, 8000, 'paid must not drop to -2000');
  });

  it('a late settlement cannot take an invoice past its total when cash already covered it', async () => {
    const { applyProviderEvent } = await import('../src/fees/payments.ts');
    const { scoped } = await import('../src/db.ts');
    const owner = client(env.app);
    assert.equal((await owner.post('/api/v1/tenants', { institution: 'Late School', name: 'Owner', email: 'o@late.test', password: PW, timezone: 'Asia/Kolkata' })).status, 201);
    const fin = await mk(owner, 'fin@late.test', ['finance']);
    const learnerId = (await owner.post('/api/v1/learners', { name: 'Late Learner', externalId: 'L-1' })).data.id;
    const invoiceId = (await fin.post('/api/v1/fees/invoices', { learnerId, description: 'Tuition', kind: 'tuition', amountMinor: 10000, dueDate: '2999-01-01' })).data.id;
    const tenantId = (await env.db.query('select tenant_id from invoices where id = $1', [invoiceId])).rows[0].tenant_id;
    // The original online attempt was cancelled (failed) earlier; the family then paid cash.
    const late = (await env.db.query(
      `insert into payments (tenant_id, invoice_id, method, amount_minor, currency, status, provider, provider_ref) values ($1,$2,'online',10000,'INR','failed','sandbox','ref-late-1') returning id`,
      [tenantId, invoiceId])).rows[0].id;
    assert.equal((await fin.post(`/api/v1/fees/invoices/${invoiceId}/payments/manual`, { method: 'cash', amountMinor: 10000, reference: 'Counter 4' })).status, 201);

    const result = await scoped(env.db, tenantId, async (q) => {
      const pay = (await q.query('select * from payments where id = $1', [late])).rows[0];
      return applyProviderEvent(q, pay, { id: 'evt_late_1', type: 'settled', amountMinor: 10000 });
    });
    assert.equal(result.status, 'needs_reconciliation');
    const paid = (await fin.get('/api/v1/fees/invoices')).data.invoices.find((i: any) => i.id === invoiceId).paidMinor;
    assert.equal(paid, 10000, 'the invoice must not be credited twice');
  });
});
