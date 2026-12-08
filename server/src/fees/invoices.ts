import { nextNumber } from '../numbering.ts';
import type { Tx } from '../db.ts';
import { ApiError } from '../kernel.ts';
import { bad, currency, isoDay, minor, str } from '../validate.ts';

/** Invoices with what has been paid. "Paid" counts settled payments only, minus recorded refunds. */
export const INVOICE_SQL = `
  select i.id, i.number, i.kind, i.description, i.currency, i.amount_minor::float8 as "amountMinor", i.due_date::text as "dueDate", i.created_at as "createdAt",
         l.id as "learnerId", l.name as learner, (v.invoice_id is not null) as voided, v.reason as "voidReason",
         coalesce((select sum(p.amount_minor) from payments p where p.invoice_id = i.id and p.status = 'settled'), 0)::float8
           - coalesce((select sum(r.amount_minor) from refunds r join payments p on p.id = r.payment_id where p.invoice_id = i.id), 0)::float8 as "paidMinor"
    from invoices i join learners l on l.id = i.learner_id left join invoice_voids v on v.invoice_id = i.id`;
export type InvRow = { id: string; amountMinor: number; paidMinor: number; voided: boolean; dueDate: string; [k: string]: unknown };
export const invoiceStatus = (r: InvRow, today: string) =>
  r.voided ? 'void' : r.paidMinor >= r.amountMinor ? 'paid' : r.paidMinor > 0 ? 'partial' : r.dueDate < today ? 'overdue' : 'due';

export async function paymentsFor(q: Tx, invoiceIds: string[]) {
  if (!invoiceIds.length) return new Map<string, any[]>();
  const rows = (await q.query(
    `select p.id, p.invoice_id as "invoiceId", p.method, p.status, p.amount_minor::float8 as "amountMinor", p.provider_ref as "providerRef", p.reference, p.created_at as "createdAt", p.updated_at as "updatedAt",
            rc.id as "receiptId", rc.number as "receiptNumber",
            (select jsonb_build_object('note', e.meta->>'note', 'eta', e.meta->>'eta', 'owner', e.meta->>'ownerName') from payment_events e where e.payment_id = p.id and e.type = 'case.update' order by e.id desc limit 1) as "case",
            coalesce((select sum(r.amount_minor) from refunds r where r.payment_id = p.id), 0)::float8 as "refundedMinor"
       from payments p left join receipts rc on rc.payment_id = p.id where p.invoice_id = any($1) order by p.created_at desc`, [invoiceIds])).rows;
  const by = new Map<string, any[]>();
  for (const r of rows) (by.get(r.invoiceId) ?? by.set(r.invoiceId, []).get(r.invoiceId)!).push(r);
  return by;
}



/**
 * `lock` serialises every write that creates money against one invoice (manual cash, online pay, UPI, void).
 * The lock is taken in its own statement first, so the balance read that follows sees the commit of any
 * payment that was waiting on it: two cashiers can no longer both pass the "outstanding" check.
 */
export async function loadInvoiceRow(q: Tx, tenantId: string, id: string, lock = false) {
  // Advisory lock, not `for update`: the app role has no UPDATE privilege on invoices. Released at commit.
  if (lock) await q.query('select pg_advisory_xact_lock(hashtext($1))', ['invoice:' + id]);
  const r =(await q.query(`${INVOICE_SQL} where i.id = $1 and i.tenant_id = $2`, [id, tenantId])).rows[0] as InvRow | undefined;
  if (!r) throw new ApiError(404, 'not_found', 'Invoice not found');
  return r;
}

/** Invoices are append-only: this inserts a new one with the next number. Nothing here edits an existing invoice. */
export async function createInvoice(q: Tx, who: { tenantId: string; userId: string; currency: string }, learnerId: string, b: Record<string, unknown>) {
  const kind = String(b.kind ?? 'tuition');
  if (!['admission', 'tuition', 'exam', 'transport', 'other'].includes(kind)) throw bad('kind must be admission, tuition, exam, transport or other');
  const cur = b.currency === undefined ? who.currency : currency(b.currency);
  const number = await nextNumber(q, who.tenantId, 'invoice', 'INV');
  const r = await q.query(
    `insert into invoices (tenant_id, learner_id, number, kind, description, currency, amount_minor, due_date, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [who.tenantId, learnerId, number, kind, str(b.description, 'description', 2, 200), cur, minor(b.amountMinor), isoDay(b.dueDate, 'dueDate'), who.userId]);
  return { id: r.rows[0].id as string, number };
}

/** A paid invoice cannot be voided; the void is a recorded row, never a delete. */
export async function voidInvoice(q: Tx, tenantId: string, userId: string, inv: InvRow, reason: string) {
  if (inv.voided) throw new ApiError(409, 'already_void', 'This invoice is already void');
  if ((await q.query(`select 1 from payments where invoice_id = $1 and status <> 'failed'`, [inv.id])).rowCount) throw new ApiError(409, 'has_payments', 'This invoice has payments. Refund or resolve them first; a paid invoice cannot be voided.');
  await q.query('insert into invoice_voids (invoice_id, tenant_id, reason, actor_id) values ($1,$2,$3,$4)', [inv.id, tenantId, reason, userId]);
}
