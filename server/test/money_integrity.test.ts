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
