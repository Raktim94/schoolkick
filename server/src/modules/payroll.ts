import PDFDocument from 'pdfkit';
import { toCsv } from '../csv.ts';
import { ApiError, mustExist } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, isoDay, str, uuid } from '../validate.ts';

const MONEY = ['owner', 'finance'] as const;
const month = (v: unknown) => { const m = String(v ?? ''); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw bad('month must look like 2027-04'); return m; };
const whole = (v: unknown, f: string, min = 0) => { const n = Number(v); if (!Number.isInteger(n) || n < min) throw bad(`${f} must be a whole number${min ? ' above zero' : ''}`); return n; };
type Line = { name: string; kind: 'earning' | 'deduction' | 'adjustment'; amountMinor: number; note?: string };

export function payrollModule(k: Kernel) {
  // ---- rules: entered by the school, never edited, versioned ----
  k.secure('post', '/payroll/rule-sets', ['owner'], 'Enter a new version of your pay rules (earnings and deductions). Old versions never change.', async (x) => {
    const b = await x.body(), items: any[] = Array.isArray(b.items) ? b.items : [];
    if (!items.length || items.length > 30) throw bad('Give 1 to 30 rule items');
    const version = ((await x.q.query('select coalesce(max(version),0)::int v from pay_rule_sets where tenant_id = $1', [x.p.tenantId])).rows[0].v as number) + 1;
    const set = (await x.q.query('insert into pay_rule_sets (tenant_id, version, label, notes, created_by) values ($1,$2,$3,$4,$5) returning id', [x.p.tenantId, version, str(b.label, 'label', 2, 100), b.notes ? str(b.notes, 'notes', 1, 500) : null, x.p.userId])).rows[0];
    for (const i of items) {
      if (!['earning', 'deduction'].includes(i.kind) || !['fixed', 'percent_of_basic'].includes(i.calc)) throw bad('Each item needs kind (earning or deduction) and calc (fixed or percent_of_basic)');
      await x.q.query('insert into pay_rule_items (tenant_id, rule_set_id, name, kind, calc, value) values ($1,$2,$3,$4,$5,$6)', [x.p.tenantId, set.id, str(i.name, 'name', 1, 80), i.kind, i.calc, whole(i.value, 'value')]);
    }
    await x.audit('payroll.rules', 'rule_set', set.id, { version });
    return x.c.json({ id: set.id, version }, 201);
  });
  k.secure('get', '/payroll/rule-sets', [...MONEY], 'Rule versions with their items (percent items are in basis points: 1200 = 12%)', async ({ q, p }) => ({
    ruleSets: (await q.query(`select s.id, s.version, s.label, s.notes, s.created_at as "createdAt", coalesce(json_agg(json_build_object('name', i.name, 'kind', i.kind, 'calc', i.calc, 'value', i.value::float8) order by i.kind desc, i.name) filter (where i.id is not null), '[]') as items
      from pay_rule_sets s left join pay_rule_items i on i.rule_set_id = s.id where s.tenant_id = $1 group by s.id order by s.version desc`, [p.tenantId])).rows }));

  // ---- salary structures: a change is a new row with its own effective date ----
  k.secure('post', '/payroll/structures', ['owner'], 'Set a person’s salary structure from a date', async (x) => {
    const b = await x.body(), uid = uuid(b.userId, 'userId');
    if (!(await x.q.query(`select 1 from users where id = $1 and tenant_id = $2 and active and not ('guardian' = any(roles))`, [uid, x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'Staff member not found');
    const items: Line[] = (Array.isArray(b.items) ? b.items : []).map((i: any) => ({ name: str(i.name, 'name', 1, 80), kind: i.kind === 'deduction' ? 'deduction' : 'earning', amountMinor: whole(i.amountMinor, 'amountMinor', 1) }));
    if (b.ruleSetId && !(await x.q.query('select 1 from pay_rule_sets where id::text = $1 and tenant_id = $2', [uuid(b.ruleSetId, 'ruleSetId'), x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'Rule set not found');
    const r = await x.q.query('insert into salary_structures (tenant_id, user_id, basic_minor, rule_set_id, effective_from, bank_account, items, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id',
      [x.p.tenantId, uid, whole(b.basicMinor, 'basicMinor', 1), b.ruleSetId ?? null, isoDay(b.effectiveFrom, 'effectiveFrom'), b.bankAccount ? str(b.bankAccount, 'bankAccount', 4, 40) : null, JSON.stringify(items), x.p.userId]);
    await x.audit('payroll.structure', 'user', uid);
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/payroll/structures', [...MONEY], 'Current structure per person', async ({ q, p }) => ({
    structures: (await q.query(`select distinct on (s.user_id) s.id, u.name, s.basic_minor::float8 as "basicMinor", s.effective_from::text as "effectiveFrom", r.version as "ruleVersion" from salary_structures s join users u on u.id = s.user_id left join pay_rule_sets r on r.id = s.rule_set_id
      where s.tenant_id = $1 and s.effective_from <= current_date order by s.user_id, s.effective_from desc`, [p.tenantId])).rows }));
  k.secure('post', '/payroll/adjustments', ['owner'], 'Add a one-off amount (positive pays, negative deducts) to a month; the way to correct a locked run', async (x) => {
    const b = await x.body(), amt = Number(b.amountMinor);
    if (!Number.isInteger(amt) || amt === 0) throw bad('amountMinor must be a non-zero whole number');
    const uid = uuid(b.userId, 'userId');
    if (!(await x.q.query('select 1 from users where id = $1 and tenant_id = $2', [uid, x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'Person not found');
    const m = month(b.applyMonth);
    if ((await x.q.query(`select 1 from payroll_runs where tenant_id = $1 and month = $2 and status = 'locked'`, [x.p.tenantId, m])).rowCount) throw new ApiError(409, 'locked', `${m} is already locked. Apply the adjustment to a later month.`);
    const r = await x.q.query('insert into pay_adjustments (tenant_id, user_id, apply_month, name, amount_minor, reason, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [x.p.tenantId, uid, m, str(b.name, 'name', 2, 100), amt, str(b.reason, 'reason', 3, 300), x.p.userId]);
    await x.audit('payroll.adjustment', 'user', uid, { month: m, amountMinor: amt });
    return x.c.json({ id: r.rows[0].id }, 201);
  });

  // ---- the monthly run ----
  const compute = async (x: Ctx, run: { id: string; month: string; working_days: string }) => {
    const t = x.p.tenantId, first = `${run.month}-01`, wd = Number(run.working_days);
    const people = (await x.q.query(`select distinct on (s.user_id) s.user_id, u.name, s.basic_minor::float8 as basic, s.rule_set_id, s.items, s.bank_account, r.version
      from salary_structures s join users u on u.id = s.user_id and u.active left join pay_rule_sets r on r.id = s.rule_set_id
      where s.tenant_id = $1 and s.effective_from <= ($2::date + interval '1 month' - interval '1 day')::date order by s.user_id, s.effective_from desc`, [t, first])).rows;
    await x.q.query('delete from payslips where run_id = $1', [run.id]);
    let n = 0;
    for (const p of people) {
      const lines: Line[] = [{ name: 'Basic pay', kind: 'earning', amountMinor: p.basic }];
      if (p.rule_set_id) for (const i of (await x.q.query('select name, kind, calc, value::float8 as value from pay_rule_items where rule_set_id = $1 order by kind desc, name', [p.rule_set_id])).rows)
        lines.push({ name: i.name, kind: i.kind, amountMinor: Math.round(i.calc === 'fixed' ? i.value : (p.basic * i.value) / 10000), note: i.calc === 'percent_of_basic' ? `${i.value / 100}% of basic` : undefined });
      for (const i of p.items as Line[]) lines.push({ name: i.name, kind: i.kind, amountMinor: i.amountMinor });
      const att = (await x.q.query(`select coalesce(sum(case status when 'absent' then 1 when 'half_day' then 0.5 else 0 end),0)::float8 as lop from (select distinct on (day) day, status from staff_attendance where tenant_id = $1 and user_id = $2 and to_char(day,'YYYY-MM') = $3 order by day, id desc) a`, [t, p.user_id, run.month])).rows[0].lop as number;
      if (att > 0) lines.push({ name: 'Loss of pay', kind: 'deduction', amountMinor: Math.round((p.basic * att) / wd), note: `${att} of ${wd} days unpaid` });
      for (const a of (await x.q.query('select name, amount_minor::float8 as amt, reason from pay_adjustments where tenant_id = $1 and user_id = $2 and apply_month = $3 order by created_at', [t, p.user_id, run.month])).rows)
        lines.push({ name: a.name, kind: 'adjustment', amountMinor: a.amt, note: a.reason });
      const gross = lines.filter((l) => l.kind === 'earning' || (l.kind === 'adjustment' && l.amountMinor > 0)).reduce((s, l) => s + l.amountMinor, 0);
      const ded = lines.filter((l) => l.kind === 'deduction' || (l.kind === 'adjustment' && l.amountMinor < 0)).reduce((s, l) => s + Math.abs(l.amountMinor), 0);
      await x.q.query('insert into payslips (tenant_id, run_id, user_id, rule_version, lop_days, lines, gross_minor, deductions_minor, net_minor, bank_account) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [t, run.id, p.user_id, p.version ?? null, att, JSON.stringify(lines), gross, ded, gross - ded, p.bank_account]);
      n++;
    }
    return n;
  };
  k.secure('post', '/payroll/runs', ['owner'], 'Start a month’s run; preview it, then lock it', async (x) => {
    const b = await x.body(), m = month(b.month), wd = Number(b.workingDays ?? 26);
    if (!(wd >= 1 && wd <= 31)) throw bad('workingDays must be 1 to 31');
    const r = await x.q.query('insert into payroll_runs (tenant_id, month, working_days, created_by) values ($1,$2,$3,$4) returning id, month, working_days', [x.p.tenantId, m, wd, x.p.userId]).catch((e) => { if (e.code === '23505') throw new ApiError(409, 'exists', `A run for ${m} already exists`); throw e; });
    const people = await compute(x, r.rows[0]);
    await x.audit('payroll.run', 'payroll_run', r.rows[0].id, { month: m, people });
    return x.c.json({ id: r.rows[0].id, people }, 201);
  });
  k.secure('post', '/payroll/runs/:id/recalculate', ['owner'], 'Re-read attendance, structures and adjustments into a draft run', async (x) => {
    const run = (await x.q.query(`select id, month, working_days from payroll_runs where id::text = $1 and tenant_id = $2 and status = 'draft'`, [uuid(x.param('id'), 'id'), x.p.tenantId])).rows[0];
    if (!run) throw new ApiError(409, 'locked', 'Only a draft run can be recalculated');
    return { people: await compute(x, run) };
  });
  k.secure('post', '/payroll/runs/:id/lock', ['owner'], 'Lock a run. After this it can never change; corrections are adjustments in a later month.', async (x) => {
    const r = await x.q.query(`update payroll_runs set status = 'locked', locked_by = $3, locked_at = now() where id::text = $1 and tenant_id = $2 and status = 'draft' returning id, month`, [uuid(x.param('id'), 'id'), x.p.tenantId, x.p.userId]);
    if (!r.rowCount) throw new ApiError(409, 'locked', 'No draft run with that id');
    await x.audit('payroll.lock', 'payroll_run', r.rows[0].id, { month: r.rows[0].month });
    return { locked: true };
  });
  k.secure('get', '/payroll/runs', [...MONEY], 'Runs with totals', async ({ q, p }) => ({
    runs: (await q.query(`select r.id, r.month, r.status, r.working_days::float8 as "workingDays", count(s.id)::int as people, coalesce(sum(s.net_minor),0)::float8 as "netMinor" from payroll_runs r left join payslips s on s.run_id = r.id where r.tenant_id = $1 group by r.id order by r.month desc`, [p.tenantId])).rows }));
  k.secure('get', '/payroll/runs/:id/payslips', [...MONEY], 'Every payslip in a run', async (x) => (await mustExist(x, 'payroll_runs', uuid(x.param('id'), 'id'), 'Payroll run'), {
    payslips: (await x.q.query(`select s.id, u.name, s.rule_version as "ruleVersion", s.lop_days::float8 as "lopDays", s.gross_minor::float8 as "grossMinor", s.deductions_minor::float8 as "deductionsMinor", s.net_minor::float8 as "netMinor" from payslips s join users u on u.id = s.user_id where s.run_id::text = $1 and s.tenant_id = $2 order by u.name`, [uuid(x.param('id'), 'id'), x.p.tenantId])).rows }));
  k.secure('get', '/payroll/runs/:id/bank.csv', ['owner'], 'Bank-transfer file for a locked run', async (x) => {
    await mustExist(x, 'payroll_runs', uuid(x.param('id'), 'id'), 'Payroll run');
    const run = (await x.q.query(`select id, month from payroll_runs where id::text = $1 and tenant_id = $2 and status = 'locked'`, [uuid(x.param('id'), 'id'), x.p.tenantId])).rows[0];
    if (!run) throw new ApiError(409, 'not_locked', 'Lock the run before exporting the bank file');
    const rows = (await x.q.query(`select u.name, s.bank_account, s.net_minor::float8 as net from payslips s join users u on u.id = s.user_id where s.run_id = $1 and s.net_minor > 0 order by u.name`, [run.id])).rows;
    await x.audit('payroll.bank_export', 'payroll_run', run.id, { rows: rows.length });
    return new Response(toCsv([['name', 'account', 'amount', 'reference'], ...rows.map((r) => [r.name, r.bank_account ?? '', (r.net / 100).toFixed(2), `Salary ${run.month}`])]), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="salary-${run.month}.csv"` } });
  });

  // ---- payslips: staff see only their own ----
  k.secure('get', '/payroll/my-payslips', ['teacher', 'finance', 'registrar', 'owner'], 'Your payslips from locked runs', async ({ q, p }) => ({
    payslips: (await q.query(`select s.id, r.month, s.net_minor::float8 as "netMinor" from payslips s join payroll_runs r on r.id = s.run_id where s.user_id = $1 and r.status = 'locked' order by r.month desc`, [p.userId])).rows }));
  k.secure('get', '/payroll/payslips/:id/pdf', ['teacher', 'finance', 'registrar', 'owner'], 'Payslip PDF (yours, or any if you are owner or finance)', async (x) => {
    const s = (await x.q.query(`select s.*, r.month, r.status, u.name, t.name as institution, t.currency from payslips s join payroll_runs r on r.id = s.run_id join users u on u.id = s.user_id join tenants t on t.id = s.tenant_id where s.id::text = $1 and s.tenant_id = $2`, [uuid(x.param('id'), 'id'), x.p.tenantId])).rows[0];
    const sees = x.p.roles.includes('owner') || x.p.roles.includes('finance');
    if (!s || (!sees && s.user_id !== x.p.userId) || (!sees && s.status !== 'locked')) throw new ApiError(404, 'not_found', 'Payslip not found');
    const money = (m: number) => `${s.currency} ${(m / 100).toFixed(2)}`;
    const doc = new PDFDocument({ size: 'A4', margin: 56, info: { Title: `Payslip ${s.month}`, Author: s.institution } }), chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c)); const done = new Promise<Buffer>((res) => doc.on('end', () => res(Buffer.concat(chunks))));
    doc.fontSize(16).text(s.institution).fontSize(11).text(`Payslip for ${s.month}${s.status === 'draft' ? ' (DRAFT, not final)' : ''}`).moveDown().text(`Name: ${s.name}`).text(`Pay rules version: ${s.rule_version ?? 'none'}`).text(`Unpaid days: ${Number(s.lop_days)}`).moveDown();
    for (const l of s.lines as Line[]) doc.text(`${l.name}${l.note ? ` (${l.note})` : ''}`, { continued: true }).text(`${l.kind === 'deduction' ? '-' : ''}${money(l.amountMinor)}`, { align: 'right' });
    doc.moveDown().fontSize(12).text(`Gross ${money(Number(s.gross_minor))}   Deductions ${money(Number(s.deductions_minor))}   Net pay ${money(Number(s.net_minor))}`, { align: 'right' });
    doc.moveDown(2).fontSize(8).fillColor('#555').text('Prepared from rules entered by the school. The school is responsible for the correctness of these rules and for statutory compliance.');
    doc.end();
    return new Response(new Uint8Array(await done), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="payslip-${s.month}.pdf"` } });
  });
}
