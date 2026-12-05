import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { concessionShares } from '../feeplan.ts';
import type { Instalment } from '../feeplan.ts';
import { nextNumber } from '../numbering.ts';
import { bad, currency, isoDay, minor, str, uuid } from '../validate.ts';

const MONEY = ['owner', 'finance'] as const;
const csvCell = (v: unknown) => { const s = String(v ?? ''); return /^[=+\-@]/.test(s) ? `'${s}` : s; };   // spreadsheet formula injection guard
const csv = (rows: unknown[][]) => rows.map((r) => r.map((v) => `"${csvCell(v).replace(/"/g, '""')}"`).join(',')).join('\r\n') + '\r\n';

export function feePlansModule(k: Kernel) {
  k.secure('post', '/fees/structures', [...MONEY], 'Create a fee structure with instalments (editing makes a new version)', async ({ q, p, body, audit, c }) => {
    const b = await body(), name = str(b.name, 'name', 1, 80);
    const inst: Instalment[] = (Array.isArray(b.instalments) ? b.instalments : []).map((i: any) => ({ label: str(i.label, 'label', 1, 60), amountMinor: minor(i.amountMinor, 'amountMinor'), dueDate: isoDay(i.dueDate, 'dueDate') }));
    if (!inst.length || inst.length > 24) throw bad('Add 1 to 24 instalments');
    const kind = b.kind === undefined ? 'tuition' : String(b.kind);
    if (!['admission', 'tuition', 'transport', 'other'].includes(kind)) throw bad('kind must be admission, tuition, transport or other');
    const v = (await q.query('select coalesce(max(version), 0) + 1 as v from fee_structures where tenant_id = $1 and name = $2', [p.tenantId, name])).rows[0].v;
    const r = await q.query('insert into fee_structures (tenant_id, name, version, year_id, currency, kind, instalments, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id',
      [p.tenantId, name, v, b.yearId ? uuid(b.yearId, 'yearId') : null, b.currency ? currency(b.currency) : p.currency, kind, JSON.stringify(inst), p.userId]);
    await audit('fee_structure.create', 'fee_structure', r.rows[0].id, { name, version: v });
    return c.json({ id: r.rows[0].id, version: v }, 201);
  });
  k.secure('get', '/fees/structures', ['owner', 'finance', 'registrar'], 'Fee structures', async ({ q, p }) => ({
    structures: (await q.query('select id, name, version, year_id as "yearId", currency, kind, instalments, created_at as "createdAt" from fee_structures where tenant_id = $1 order by name, version desc', [p.tenantId])).rows,
  }));

  // ---- concessions: requested by finance, approved by an owner who is not the requester; never edited afterwards ----
  k.secure('post', '/fees/concessions', [...MONEY], 'Request a scholarship or waiver (needs owner approval before it applies)', async ({ q, p, body, audit, c }) => {
    const b = await body(), learnerId = uuid(b.learnerId, 'learnerId'), kind = String(b.kind);
    if (!['scholarship', 'waiver'].includes(kind)) throw bad('kind must be scholarship or waiver');
    const pct = b.percentBp === undefined ? null : Number(b.percentBp), amt = b.amountMinor === undefined ? null : Number(b.amountMinor);
    if ((pct === null) === (amt === null)) throw bad('Give either percentBp (basis points, 2500 = 25%) or amountMinor');
    if (pct !== null && !(Number.isInteger(pct) && pct >= 1 && pct <= 10000)) throw bad('percentBp must be a whole number from 1 to 10000');
    if (amt !== null) minor(amt, 'amountMinor');
    const from = isoDay(b.effectiveFrom, 'effectiveFrom'), to = b.effectiveTo ? isoDay(b.effectiveTo, 'effectiveTo') : null;
    if (to && to < from) throw bad('effectiveTo must not be before effectiveFrom');
    if (!(await q.query('select 1 from learners where id = $1 and tenant_id = $2', [learnerId, p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'Learner not found');
    const r = await q.query('insert into fee_concessions (tenant_id, learner_id, kind, percent_bp, amount_minor, effective_from, effective_to, reason, requested_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id',
      [p.tenantId, learnerId, kind, pct, amt, from, to, str(b.reason, 'reason', 3, 300), p.userId]);
    await audit('concession.request', 'fee_concession', r.rows[0].id, { learnerId, kind });
    return c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('post', '/fees/concessions/:id/approve', ['owner'], 'Approve a concession (not your own request)', async ({ q, p, param, audit }) => {
    const row = (await q.query('select requested_by, approved_at from fee_concessions where id::text = $1 and tenant_id = $2', [param('id'), p.tenantId])).rows[0];
    if (!row) throw new ApiError(404, 'not_found', 'Concession not found');
    if (row.approved_at) throw new ApiError(409, 'approved', 'Already approved');
    if (row.requested_by === p.userId) throw new ApiError(403, 'forbidden', 'A different administrator must approve a request you made');
    await q.query('update fee_concessions set approved_by = $2, approved_at = now() where id::text = $1', [param('id'), p.userId]);
    await audit('concession.approve', 'fee_concession', param('id'));
    return { ok: true };
  });
  k.secure('get', '/fees/concessions', [...MONEY], 'Concessions and their approval state', async ({ q, p }) => ({
    concessions: (await q.query(
      `select f.id, l.name as learner, f.kind, f.percent_bp as "percentBp", f.amount_minor::float8 as "amountMinor", f.effective_from::text as "effectiveFrom", f.effective_to::text as "effectiveTo", f.reason, (f.approved_at is not null) as approved
         from fee_concessions f join learners l on l.id = f.learner_id where f.tenant_id = $1 order by f.created_at desc`, [p.tenantId])).rows,
  }));

  /** What issuing would create for each learner, given approved concessions and what is already issued. */
  const plan = async (x: Ctx, structureId: string, classId: string) => {
    const s = (await x.q.query('select id, name, version, currency, kind, instalments from fee_structures where id::text = $1 and tenant_id = $2', [structureId, x.p.tenantId])).rows[0];
    if (!s) throw new ApiError(404, 'not_found', 'Fee structure not found');
    const inst = s.instalments as Instalment[];
    const kids = (await x.q.query('select l.id, l.name from enrollments e join learners l on l.id = e.learner_id and not l.archived where e.class_id = $1 and e.tenant_id = $2 order by l.name', [uuid(classId, 'classId'), x.p.tenantId])).rows;
    if (!kids.length) throw bad('That class has no enrolled learners');
    const cons = (await x.q.query(`select id, learner_id, percent_bp as "percentBp", amount_minor::float8 as "amountMinor", effective_from::text as "effectiveFrom", effective_to::text as "effectiveTo" from fee_concessions where tenant_id = $1 and approved_at is not null order by created_at`, [x.p.tenantId])).rows;
    const done = new Set((await x.q.query('select learner_id || \':\' || idx as k from fee_issuances where structure_id = $1', [s.id])).rows.map((r) => r.k));
    const lines = kids.flatMap((kid) => {
      const shares = concessionShares(inst, cons.filter((c) => c.learner_id === kid.id));
      return inst.map((i, n) => ({ learnerId: kid.id as string, learner: kid.name as string, idx: n, label: i.label, dueDate: i.dueDate, listMinor: i.amountMinor, concessionMinor: shares[n]!.concessionMinor, concessionId: shares[n]!.concessionId,
        payableMinor: i.amountMinor - shares[n]!.concessionMinor, alreadyIssued: done.has(`${kid.id}:${n}`) }));
    });
    return { structure: s, lines };
  };
  const summary = (lines: { payableMinor: number; alreadyIssued: boolean }[]) => ({
    toIssue: lines.filter((l) => !l.alreadyIssued && l.payableMinor > 0).length, fullyWaived: lines.filter((l) => !l.alreadyIssued && l.payableMinor === 0).length, alreadyIssued: lines.filter((l) => l.alreadyIssued).length,
    totalMinor: lines.filter((l) => !l.alreadyIssued).reduce((n, l) => n + l.payableMinor, 0),
  });
  k.secure('post', '/fees/structures/:id/preview', [...MONEY], 'Preview issuing a structure to a class (changes nothing)', async (x) => {
    const { lines } = await plan(x, x.param('id'), String((await x.body()).classId));
    return { summary: summary(lines), lines };
  });
  k.secure('post', '/fees/structures/:id/issue', [...MONEY], 'Issue the structure to a class. Safe to repeat: only missing instalments are created', async (x) => {
    const { structure: s, lines } = await plan(x, x.param('id'), String((await x.body()).classId));
    let created = 0, waived = 0;
    for (const l of lines.filter((l) => !l.alreadyIssued)) {
      let invoiceId: string | null = null;
      if (l.payableMinor > 0) {
        const number = await nextNumber(x.q, x.p.tenantId, 'invoice', 'INV');
        invoiceId = (await x.q.query(`insert into invoices (tenant_id, learner_id, number, kind, description, currency, amount_minor, due_date, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
          [x.p.tenantId, l.learnerId, number, s.kind, `${s.name} v${s.version}: ${l.label}`.slice(0, 200), s.currency, l.payableMinor, l.dueDate, x.p.userId])).rows[0].id;
        created++;
      } else waived++;
      const ins = await x.q.query('insert into fee_issuances (structure_id, learner_id, idx, tenant_id, invoice_id, list_minor, concession_minor, concession_id) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing', [s.id, l.learnerId, l.idx, x.p.tenantId, invoiceId, l.listMinor, l.concessionMinor, l.concessionId]);
      if (!ins.rowCount) throw new ApiError(409, 'concurrent', 'Another issue run is in progress for this structure. Try again.'); // rolls this whole request back
    }
    await x.audit('fee_structure.issue', 'fee_structure', s.id, { created, waived });
    return x.c.json({ created, waived, alreadyIssued: lines.filter((l) => l.alreadyIssued).length }, 201);
  });

  // ---- accounting export: one auditable CSV of invoices, settled payments and refunds in a date range ----
  k.secure('get', '/fees/export.csv', [...MONEY], 'Accounting export (CSV): invoices, payments and refunds between two dates', async (x) => {
    const from = isoDay(x.qs('from') ?? '2000-01-01', 'from'), to = isoDay(x.qs('to') ?? '2999-12-31', 'to');
    const rows: unknown[][] = [['type', 'date', 'number', 'reference', 'student_id', 'learner', 'currency', 'amount_minor', 'method_or_status', 'invoice_number']];
    const inv = (await x.q.query(`select i.number, i.created_at::date::text as d, l.external_id, l.name, i.currency, i.amount_minor::text as a, case when v.invoice_id is not null then 'void' else i.kind end as st
      from invoices i join learners l on l.id = i.learner_id left join invoice_voids v on v.invoice_id = i.id where i.tenant_id = $1 and i.created_at::date between $2 and $3 order by i.number`, [x.p.tenantId, from, to])).rows;
    for (const r of inv) rows.push(['invoice', r.d, r.number, '', r.external_id, r.name, r.currency, r.a, r.st, r.number]);
    const pay = (await x.q.query(`select r.number as rn, p.updated_at::date::text as d, p.reference, l.external_id, l.name, p.currency, p.amount_minor::text as a, p.method, i.number as inv
      from payments p join invoices i on i.id = p.invoice_id join learners l on l.id = i.learner_id left join receipts r on r.payment_id = p.id where p.tenant_id = $1 and p.status = 'settled' and p.updated_at::date between $2 and $3 order by p.updated_at`, [x.p.tenantId, from, to])).rows;
    for (const r of pay) rows.push(['payment', r.d, r.rn, r.reference, r.external_id, r.name, r.currency, r.a, r.method, r.inv]);
    const ref = (await x.q.query(`select f.created_at::date::text as d, f.reason, l.external_id, l.name, p.currency, f.amount_minor::text as a, i.number as inv
      from refunds f join payments p on p.id = f.payment_id join invoices i on i.id = p.invoice_id join learners l on l.id = i.learner_id where f.tenant_id = $1 and f.created_at::date between $2 and $3 order by f.created_at`, [x.p.tenantId, from, to])).rows;
    for (const r of ref) rows.push(['refund', r.d, '', r.reason, r.external_id, r.name, r.currency, '-' + r.a, 'refund', r.inv]);
    await x.audit('fees.export', 'tenant', x.p.tenantId, { from, to, rows: rows.length - 1 });
    return new Response(csv(rows), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="schoolkick-accounts-${from}-to-${to}.csv"`, 'cache-control': 'no-store' } });
  });

  // ---- guardian statement: due, paid, refunded and pending-confirmation kept apart ----
  k.secure('get', '/guardian/statement', ['guardian'], 'Per child: amount due, paid, refunded and payments awaiting confirmation', async ({ q, p }) => ({
    children: (await q.query(
      `select l.id as "learnerId", l.name as learner, i.currency,
         coalesce(sum(i.amount_minor) filter (where v.invoice_id is null), 0)::float8 as "billedMinor",
         coalesce(sum((select sum(pay.amount_minor) from payments pay where pay.invoice_id = i.id and pay.status = 'settled')) filter (where v.invoice_id is null), 0)::float8 as "paidMinor",
         coalesce(sum((select sum(f.amount_minor) from refunds f join payments pay on pay.id = f.payment_id where pay.invoice_id = i.id)) filter (where v.invoice_id is null), 0)::float8 as "refundedMinor",
         coalesce(sum((select sum(pay.amount_minor) from payments pay where pay.invoice_id = i.id and pay.status in ('initiated','processing','needs_reconciliation'))) filter (where v.invoice_id is null), 0)::float8 as "pendingMinor"
       from guardianships g join learners l on l.id = g.learner_id join invoices i on i.learner_id = l.id left join invoice_voids v on v.invoice_id = i.id
      where g.user_id = $1 and g.tenant_id = $2 group by l.id, l.name, i.currency order by l.name`, [p.userId, p.tenantId])).rows
      .map((r) => ({ ...r, dueMinor: Math.max(0, r.billedMinor - (r.paidMinor - r.refundedMinor)) })),
  }));
}
