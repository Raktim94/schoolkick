import { emitEvent } from '../modules/integrations.ts';
import { nextNumber } from '../numbering.ts';
import type { Tx } from '../db.ts';
import { bad } from '../validate.ts';

/**
 * Payment domain: the payment state machine, receipt issue and provider-event handling.
 * Everything here takes a transaction (Tx) and never opens its own, so callers decide the unit of work.
 */
export type Status = 'initiated' | 'processing' | 'settled' | 'failed' | 'needs_reconciliation' | 'reversed';
export type Pay = { id: string; tenant_id: string; invoice_id: string; payer_id: string | null; method: string; amount_minor: string; currency: string; status: Status; provider_ref: string | null };
export const OPEN: Status[] = ['initiated', 'processing', 'needs_reconciliation'];

const num = (v: unknown) => Number(v);

export const audit = (q: Tx, tenantId: string, actor: string | null, action: string, entity: string, id: string, meta: object = {}) =>
  q.query('insert into audit_events (tenant_id, actor_id, action, entity, entity_id, meta) values ($1,$2,$3,$4,$5,$6)', [tenantId, actor, action, entity, id, meta]);

export const event = (q: Tx, tenantId: string, paymentId: string, type: string, o: { providerEventId?: string; amount?: number; actor?: string | null; meta?: object } = {}) =>
  q.query(`insert into payment_events (tenant_id, payment_id, type, provider_event_id, amount_minor, actor_id, meta) values ($1,$2,$3,$4,$5,$6,$7)
           on conflict do nothing returning id`, [tenantId, paymentId, type, o.providerEventId ?? null, o.amount ?? null, o.actor ?? null, o.meta ?? {}]);
/** Record money received outside the app (cash, bank, a scholarship paid by a third party) as a settled payment with a receipt. */
export async function postManualPayment(q: Tx, tenantId: string, invoice: { id: string; currency: string }, amountMinor: number, method: string, reference: string, actor: string, note?: string) {
  const p = (await q.query(`insert into payments (tenant_id, invoice_id, method, reference, amount_minor, currency, status) values ($1,$2,$3,$4,$5,$6,'initiated') returning *`, [tenantId, invoice.id, method, reference, amountMinor, invoice.currency])).rows[0] as Pay;
  await event(q, tenantId, p.id, 'manual.recorded', { actor, amount: amountMinor, meta: { method, reference, note } });
  await setStatus(q, p, 'settled', actor, 'status.change', { manual: true });
  return { ...((await q.query('select id, number from receipts where payment_id = $1', [p.id])).rows[0] as { id: string; number: string }), paymentId: p.id };
}

/** Moves a payment to a new status and issues the receipt the first time it settles. All callers go through here. */
export async function setStatus(q: Tx, pay: Pay, next: Status, actor: string | null, type: string, meta: object = {}) {
  if (next === pay.status) return;
  await q.query('update payments set status = $2, updated_at = now() where id = $1', [pay.id, next]);
  await event(q, pay.tenant_id, pay.id, type, { actor, meta: { from: pay.status, to: next, ...meta } });
  await audit(q, pay.tenant_id, actor, `payment.${next}`, 'payment', pay.id, { from: pay.status, ...meta });
  if (next === 'settled') { await issueReceipt(q, { ...pay, status: next }, actor); await emitEvent(q, pay.tenant_id, 'payment.settled', { paymentId: pay.id }); }
}

export async function issueReceipt(q: Tx, pay: Pay, actor: string | null) {
  if ((await q.query('select 1 from receipts where payment_id = $1', [pay.id])).rowCount) return; // a payment gets one receipt, ever
  const d = (await q.query(
    `select i.number as inv, i.description, i.kind, l.name as learner, t.name as institution, u.name as payer
       from invoices i join learners l on l.id = i.learner_id join tenants t on t.id = i.tenant_id left join users u on u.id = $2 where i.id = $1`, [pay.invoice_id, pay.payer_id])).rows[0];
  const ref = (await q.query(`select reference, (select meta->>'utr' from payment_events e where e.payment_id = $1 and e.type = 'payer.claimed' order by e.id desc limit 1) as utr from payments where id = $1`, [pay.id])).rows[0];
  const number = await nextNumber(q, pay.tenant_id, 'receipt', 'RCT');
  const r = (await q.query(
    `insert into receipts (tenant_id, payment_id, number, amount_minor, currency, snapshot) values ($1,$2,$3,$4,$5,$6) returning id`,
    [pay.tenant_id, pay.id, number, pay.amount_minor, pay.currency, { institution: d.institution, learner: d.learner, payer: d.payer ?? null, invoice: d.inv, description: d.description, kind: d.kind, method: pay.method, providerRef: pay.provider_ref, reference: ref.reference ?? null, utr: ref.utr ?? null }])).rows[0];
  await audit(q, pay.tenant_id, actor, 'receipt.issue', 'receipt', r.id, { number, payment: pay.id });
}

/**
 * One provider message. Duplicates (same event id) are ignored, out-of-order or contradictory messages
 * never silently undo a settled payment: they park it in `needs_reconciliation` for a human.
 */
export async function applyProviderEvent(q: Tx, pay: Pay, ev: { id: string; type: string; amountMinor?: number }) {
  const first = await event(q, pay.tenant_id, pay.id, `provider.${ev.type}`, { providerEventId: ev.id, amount: ev.amountMinor });
  if (!first.rowCount) return { duplicate: true, status: pay.status };
  let next: Status = pay.status, reason: string | undefined;
  // Money on the invoice from every other payment (settled, minus refunds). A late settlement must not push it past the invoice total.
  const others = num((await q.query(
    `select coalesce((select sum(p.amount_minor) from payments p where p.invoice_id = $1 and p.id <> $2 and p.status = 'settled'), 0)
          - coalesce((select sum(r.amount_minor) from refunds r join payments p on p.id = r.payment_id where p.invoice_id = $1 and p.id <> $2), 0) as s`,
    [pay.invoice_id, pay.id])).rows[0].s);
  const invoiceTotal = num((await q.query('select amount_minor from invoices where id = $1', [pay.invoice_id])).rows[0].amount_minor);
  const refunded = num((await q.query('select coalesce(sum(amount_minor), 0) as s from refunds where payment_id = $1', [pay.id])).rows[0].s);
  if (ev.type === 'processing') { if (pay.status === 'initiated') next = 'processing'; }
  else if (ev.type === 'settled') {
    if (ev.amountMinor !== num(pay.amount_minor)) { if (pay.status !== 'settled') { next = 'needs_reconciliation'; reason = 'amount_mismatch'; } }
    else if (['initiated', 'processing', 'failed', 'needs_reconciliation'].includes(pay.status)) {
      if (pay.status !== 'settled' && others + num(pay.amount_minor) > invoiceTotal) { next = 'needs_reconciliation'; reason = 'would_overpay_invoice'; }
      else { next = 'settled'; if (pay.status === 'failed') reason = 'late_settlement_after_failure'; }
    }
  } else if (ev.type === 'failed') {
    if (pay.status === 'initiated' || pay.status === 'processing') next = 'failed';
    else if (pay.status === 'settled') {
      // Once refunds exist, the money has already been partly returned: the status must stay settled, or the invoice would show negative paid.
      if (refunded > 0) reason = 'event_after_refund_recorded'; else { next = 'needs_reconciliation'; reason = 'failed_after_settled'; }
    }
  } else if (ev.type === 'refunded' || ev.type === 'chargeback') {
    if (pay.status === 'settled') { if (refunded > 0) reason = 'event_after_refund_recorded'; else { next = 'needs_reconciliation'; reason = `provider_${ev.type}`; } }
  } else throw bad('unknown event type');
  await setStatus(q, pay, next, null, 'status.change', { providerEvent: ev.id, ...(reason ? { reason } : {}) });
  return { duplicate: false, status: next };
}
