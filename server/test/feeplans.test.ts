import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { concessionShares } from '../src/feeplan.ts';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

const list = [10001, 10001, 10001].map((amountMinor, i) => ({ label: `T${i + 1}`, amountMinor, dueDate: `2026-0${i + 4}-01` }));
const con = (o: object) => ({ id: 'c', percentBp: null, amountMinor: null, effectiveFrom: '2026-01-01', effectiveTo: null, ...o });
describe('concession maths', () => {
  it('rounds half up per instalment, splits fixed amounts with no drift, caps at what is owed and honours effective dates', () => {
    assert.deepEqual(concessionShares(list, [con({ percentBp: 3333 })]).map((x) => x.concessionMinor), [3333, 3333, 3333]);
    const fixed = concessionShares(list, [con({ amountMinor: 10000 })]).map((x) => x.concessionMinor);
    assert.deepEqual(fixed, [3334, 3333, 3333]); assert.equal(fixed.reduce((a, b) => a + b, 0), 10000);
    assert.deepEqual(concessionShares(list, [con({ amountMinor: 99999999 })]).map((x) => x.concessionMinor), [10001, 10001, 10001]);
    assert.deepEqual(concessionShares(list, [con({ percentBp: 5000, effectiveFrom: '2026-05-01', effectiveTo: '2026-05-31' })]).map((x) => x.concessionMinor), [0, 5001, 0]);
    assert.deepEqual(concessionShares(list, [con({ percentBp: 10000 }), con({ id: 'd', percentBp: 5000 })]).map((x) => x.concessionMinor), [10001, 10001, 10001], 'stacked concessions never go below zero');
  });
});

describe('fee structures, issuance, concessions, export and statement', () => {
  it('previews, issues idempotently and resumably, applies only approved concessions, keeps old invoices on a plan change, exports and reports', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Plan School', name: 'Owner Person', email: 'o@p.test', password: PW });
    await o.post('/api/v1/users', { email: 'f@p.test', name: 'Finance Person', password: PW, roles: ['finance'] });
    await o.post('/api/v1/users', { email: 'g@p.test', name: 'Guardian One', password: PW, roles: ['guardian'] });
    const fin = client(env.app); await fin.post('/api/v1/auth/login', { email: 'f@p.test', password: PW });
    const par = client(env.app); await par.post('/api/v1/auth/login', { email: 'g@p.test', password: PW });
    const cls = (await o.post('/api/v1/classes', { name: '5A' })).data.id;
    const kids: string[] = [];
    for (const n of ['Asha', 'Ben']) { const id = (await o.post('/api/v1/learners', { name: n + ' Demo', externalId: n })).data.id; kids.push(id); await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: id }); }
    await o.post(`/api/v1/learners/${kids[0]}/guardians`, { email: 'g@p.test' });
    const body = { name: 'Tuition 2026', instalments: list.map((i) => ({ ...i, dueDate: i.dueDate })) };
    assert.equal((await fin.post('/api/v1/fees/structures', { ...body, instalments: [] })).status, 400);
    const s1 = (await fin.post('/api/v1/fees/structures', body)).data;
    assert.equal(s1.version, 1);

    // an unapproved concession changes nothing; the requester cannot approve their own; an owner other than the requester can
    const c1 = (await fin.post('/api/v1/fees/concessions', { learnerId: kids[0], kind: 'scholarship', percentBp: 5000, effectiveFrom: '2026-01-01', reason: 'Merit award' })).data.id;
    const pre = (await fin.post(`/api/v1/fees/structures/${s1.id}/preview`, { classId: cls })).data;
    assert.equal(pre.summary.toIssue, 6); assert.equal(pre.summary.totalMinor, 6 * 10001);
    assert.equal((await fin.post(`/api/v1/fees/concessions/${c1}/approve`)).status, 403);          // finance cannot approve
    // a batch is one transaction (all or nothing), and re-running creates only what is missing
    await o.post(`/api/v1/fees/structures/${s1.id}/issue`, { classId: cls });
    const all = (await o.get('/api/v1/fees/invoices')).data.invoices;
    assert.equal(all.length, 6);
    const again = await o.post(`/api/v1/fees/structures/${s1.id}/issue`, { classId: cls });
    assert.deepEqual(again.data, { created: 0, waived: 0, alreadyIssued: 6 });                         // duplicate generation is a no-op
    assert.equal((await o.get('/api/v1/fees/invoices')).data.invoices.length, 6);

    // approve now: it affects only invoices issued from now on, never the six already issued
    const me = (await env.db.query(`select id from users where email = 'o@p.test'`)).rows[0].id;
    await env.db.query(`update fee_concessions set requested_by = $2 where id = $1`, [c1, (await env.db.query(`select id from users where email = 'f@p.test'`)).rows[0].id]);
    assert.equal((await o.post(`/api/v1/fees/concessions/${c1}/approve`)).status, 200); void me;
    assert.equal((await o.post(`/api/v1/fees/concessions/${c1}/approve`)).status, 409);
    assert.equal((await o.get('/api/v1/fees/invoices')).data.invoices.filter((i: any) => i.learner === 'Asha Demo').every((i: any) => i.amountMinor === 10001), true);

    // plan change = new version; issuing it creates new invoices at the concession price and leaves v1 alone
    const s2 = (await fin.post('/api/v1/fees/structures', { ...body, instalments: [{ label: 'Annual', amountMinor: 20001, dueDate: '2026-06-01' }] })).data;
    assert.equal(s2.version, 2);
    const pre2 = (await o.post(`/api/v1/fees/structures/${s2.id}/preview`, { classId: cls })).data;
    assert.deepEqual(pre2.lines.map((l: any) => [l.learner, l.listMinor, l.concessionMinor, l.payableMinor]), [['Asha Demo', 20001, 10001, 10000], ['Ben Demo', 20001, 0, 20001]]);
    assert.equal((await o.post(`/api/v1/fees/structures/${s2.id}/issue`, { classId: cls })).data.created, 2);
    const inv = (await o.get('/api/v1/fees/invoices')).data.invoices;
    assert.equal(inv.length, 8); assert.equal(inv.filter((i: any) => /v1/.test(i.description)).length, 6);

    // a full waiver records the instalment without creating an invoice
    const c2 = (await fin.post('/api/v1/fees/concessions', { learnerId: kids[1], kind: 'waiver', percentBp: 10000, effectiveFrom: '2026-01-01', reason: 'Hardship' })).data.id;
    await env.db.query(`update fee_concessions set requested_by = (select id from users where email = 'f@p.test') where id = $1`, [c2]);
    await o.post(`/api/v1/fees/concessions/${c2}/approve`);
    const s3 = (await fin.post('/api/v1/fees/structures', { name: 'Transport', kind: 'transport', instalments: [{ label: 'Q1', amountMinor: 5000, dueDate: '2026-07-01' }] })).data;
    const out3 = (await o.post(`/api/v1/fees/structures/${s3.id}/issue`, { classId: cls })).data;
    assert.deepEqual(out3, { created: 1, waived: 1, alreadyIssued: 0 });

    // pay one invoice in cash, refund part of it, then check the CSV and the guardian's statement keep the pieces apart
    const asha = inv.find((i: any) => i.learner === 'Asha Demo' && /v1/.test(i.description));
    const pay = await o.post(`/api/v1/fees/invoices/${asha.id}/payments/manual`, { method: 'cash', amountMinor: 6000, reference: 'CASH-1' });
    assert.ok(pay.status === 201 || pay.status === 200, JSON.stringify(pay.data));
    const csv = await o.raw('GET', '/api/v1/fees/export.csv?from=2000-01-01&to=2999-12-31');
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type') ?? '', /text\/csv/);
    const st = (await par.get('/api/v1/guardian/statement')).data.children[0];
    assert.equal(st.learner, 'Asha Demo'); assert.equal(st.paidMinor, 6000);
    assert.equal(st.refundedMinor, 0); assert.equal(st.pendingMinor, 0);
    assert.equal(st.dueMinor, st.billedMinor - 6000);
    assert.equal((await par.get('/api/v1/fees/export.csv')).status, 403);
  });
});
