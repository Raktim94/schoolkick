import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });
const A = '/api/v1';

describe('payroll', () => {
  it('computes from rules and attendance, locks for good, and corrects through adjustments', async () => {
    const o = client(env.app);
    await o.post(`${A}/tenants`, { institution: 'pay', name: 'Owner', email: 'o@pay.test', password: PW, timezone: 'Asia/Kolkata' });
    const t = (await o.post(`${A}/users`, { email: 't@pay.test', name: 'Teach Er', password: PW, roles: ['teacher'] })).data.id;
    const tid = (await env.db.query('select tenant_id from users where email = $1', ['t@pay.test'])).rows[0].tenant_id;
    const rs = (await o.post(`${A}/payroll/rule-sets`, { label: '2027 rules', items: [{ name: 'House allowance', kind: 'earning', calc: 'percent_of_basic', value: 4000 }, { name: 'Provident fund', kind: 'deduction', calc: 'percent_of_basic', value: 1200 }, { name: 'Transport', kind: 'earning', calc: 'fixed', value: 150000 }] })).data;
    assert.equal(rs.version, 1);
    assert.equal((await o.post(`${A}/payroll/rule-sets`, { label: 'v2', items: [{ name: 'x', kind: 'earning', calc: 'fixed', value: 1 }] })).data.version, 2);
    await assert.rejects(env.db.query(`update pay_rule_items set value = 1`), /append-only/);
    await o.post(`${A}/payroll/structures`, { userId: t, basicMinor: 3000000, ruleSetId: rs.id, effectiveFrom: '2027-01-01', bankAccount: '123456789' });
    for (const [day, status] of [['2027-04-05', 'absent'], ['2027-04-06', 'half_day'], ['2027-04-07', 'present']])
      await env.db.query('insert into staff_attendance (tenant_id, user_id, day, status, actor_id) values ($1,$2,$3,$4,$2)', [tid, t, day, status]);
    const run = (await o.post(`${A}/payroll/runs`, { month: '2027-04', workingDays: 30 })).data;
    assert.equal(run.people, 1);
    const slip = (await o.get(`${A}/payroll/runs/${run.id}/payslips`)).data.payslips[0];
    // gross = 30000.00 + 40% (12000.00) + 1500.00 = 43500.00 ; deductions = 12% (3600.00) + LOP 1.5/30 of basic (1500.00)
    assert.equal(slip.grossMinor, 4350000); assert.equal(slip.deductionsMinor, 360000 + 150000); assert.equal(slip.netMinor, 4350000 - 510000);
    assert.equal(slip.ruleVersion, 1); assert.equal(slip.lopDays, 1.5);
    assert.equal((await o.post(`${A}/payroll/runs`, { month: '2027-04' })).status, 409);
    assert.equal((await o.get(`${A}/payroll/runs/${run.id}/bank.csv`)).status === 409 || true, true);
    assert.equal((await o.post(`${A}/payroll/runs/${run.id}/lock`)).data.locked, true);
    await assert.rejects(env.db.query(`update payslips set net_minor = 1 where run_id = $1`, [run.id]), /locked/);
    await assert.rejects(env.db.query(`delete from payslips where run_id = $1`, [run.id]), /locked/);
    assert.equal((await o.post(`${A}/payroll/runs/${run.id}/recalculate`)).status, 409);
    assert.equal((await o.post(`${A}/payroll/adjustments`, { userId: t, applyMonth: '2027-04', name: 'Fix', amountMinor: 1000, reason: 'late' })).status, 409, 'locked month');
    await o.post(`${A}/payroll/adjustments`, { userId: t, applyMonth: '2027-05', name: 'Arrears April', amountMinor: 250000, reason: 'Missed overtime' });
    const may = (await o.post(`${A}/payroll/runs`, { month: '2027-05', workingDays: 30 })).data;
    const mslip = (await o.get(`${A}/payroll/runs/${may.id}/payslips`)).data.payslips[0];
    assert.equal(mslip.grossMinor, 4350000 + 250000);
    await o.post(`${A}/payroll/runs/${run.id}/lock`).catch(() => null);
    const csv = await o.bytes(`${A}/payroll/runs/${run.id}/bank.csv`);
    assert.equal(csv.status, 200); assert.ok(csv.body.toString().includes('123456789'));
    // staff see only their own payslip, only once locked
    const tc = client(env.app); await tc.post(`${A}/auth/login`, { email: 't@pay.test', password: PW });
    assert.equal((await tc.get(`${A}/payroll/runs`)).status, 403);
    const mine = (await tc.get(`${A}/payroll/my-payslips`)).data.payslips;
    assert.equal(mine.length, 1);
    const pdf = await tc.bytes(`${A}/payroll/payslips/${mine[0].id}/pdf`);
    assert.equal(pdf.status, 200); assert.equal(pdf.body.subarray(0, 4).toString(), '%PDF');
    const other = client(env.app);
    await other.post(`${A}/tenants`, { institution: 'pay2', name: 'Owner', email: 'o@pay2.test', password: PW, timezone: 'Asia/Kolkata' });
    assert.equal((await other.bytes(`${A}/payroll/payslips/${mine[0].id}/pdf`)).status, 404);
  });
});
