import { confirmDialog } from './dialogs';
import { LearnerSelect } from './Corrections';
import { t } from './i18n';
import { digits, money } from './money';
import { useEffect, useState } from 'react';
import { localeTag } from './i18n';
import type { FormEvent, ReactNode } from 'react';
import { api } from './api';
import { Qr } from './Qr';
import { Link, navigate } from './router';
import { Empty, fmtTime, Loading, PageHead, Status, useAction, useApi } from './ui';

const toMinor = (text: string, cur: string) => Math.round(Number(text) * 10 ** digits(cur));
const day = (iso: string) => new Date(iso + (iso.length === 10 ? 'T00:00:00' : '')).toLocaleDateString(localeTag(), { day: 'numeric', month: 'short', year: 'numeric' });
const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement | HTMLSelectElement).value;

/* ---------- states: a glyph and a word, never colour alone ---------- */
const INV: Record<string, { word: string; glyph: string; tone: string }> = {
  due: { word: 'Due', glyph: '•', tone: 'info' }, overdue: { word: 'Overdue', glyph: '!', tone: 'bad' }, partial: { word: 'Partly paid', glyph: '◐', tone: 'info' },
  paid: { word: 'Paid', glyph: '✓', tone: 'ok' }, void: { word: 'Cancelled', glyph: '–', tone: 'muted' },
};
const PAY: Record<string, { word: string; glyph: string; tone: string }> = {
  initiated: { word: 'Checkout started, not finished', glyph: '…', tone: 'info' }, processing: { word: 'Waiting for the bank to confirm', glyph: '…', tone: 'info' },
  settled: { word: 'Paid', glyph: '✓', tone: 'ok' }, failed: { word: 'Not completed', glyph: '×', tone: 'muted' },
  needs_reconciliation: { word: 'Under review by the school', glyph: '!', tone: 'bad' }, reversed: { word: 'Reversed', glyph: '↩', tone: 'muted' },
};
export const Badge = ({ k, map = INV }: { k: string; map?: typeof INV }) => {
  const s = map[k] ?? { word: k, glyph: '•', tone: 'info' };
  return <span className={`pill ${s.tone}`}><i aria-hidden="true">{s.glyph}</i>{s.word}</span>;
};

type Payment = { id: string; status: string; method: string; amountMinor: number; providerRef: string | null; reference: string | null; createdAt: string; updatedAt: string; receiptId: string | null; receiptNumber: string | null; refundedMinor: number; case: { note: string | null; eta: string | null; owner: string | null } | null };
type GInvoice = { id: string; number: string; description: string; currency: string; amountMinor: number; paidMinor: number; outstandingMinor: number; dueDate: string; learner: string; status: string; payments: Payment[]; openPayment: Payment | null; doNotPayAgain: boolean; canPay: boolean; canUpi: boolean; payBlockedReason: string | null };

/* ================= Parent / guardian ================= */
export function GuardianFees() {
  const { data, loading, error, reload } = useApi<{ invoices: GInvoice[]; onlineAvailable: boolean; upiAvailable: boolean; sandbox: boolean }>('/guardian/fees');
  const act = useAction();
  if (loading && !data) return <Loading />;
  if (error && !data) return <Status kind="error">{error}</Status>;
  const pay = (inv: GInvoice, how: 'pay' | 'upi') => act.run(async () => { const r = await api<{ paymentId: string }>('POST', `/guardian/invoices/${inv.id}/${how}`, {}); navigate(`/pay/${r.paymentId}`); });
  const groups = new Map<string, GInvoice[]>();
  for (const i of data?.invoices ?? []) (groups.get(i.learner) ?? groups.set(i.learner, []).get(i.learner)!).push(i);
  if (!groups.size) return <><PageHead title="Fees" /><Empty title={t('No fees to show')} hint={t('When the school raises a fee for your child, it appears here with its receipt once paid.')} /></>;
  return (
    <>
      <PageHead title="Fees" sub="Amounts are shown as paid only after the bank or school confirms them." />
      <p className="muted small-print">{data?.onlineAvailable || data?.upiAvailable ? t('You can also pay cash at the school office.') : t('Pay at the school office.')}{' '}{t('Staff record it and the receipt appears here, ready to print.')}</p>
      {data?.sandbox && <Status kind="info">{t('This school is using a test payment provider. No real money moves.')}</Status>}
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {[...groups].map(([learner, list]) => (
        <section key={learner} className="stack" aria-labelledby={`f-${learner}`}>
          <h2 id={`f-${learner}`}>{learner}</h2>
          <ul className="cards wide">
            {list.map((i) => (
              <li key={i.id} className="card static">
                <div className="split"><b>{i.description}</b><Badge k={i.status} /></div>
                <p className="muted small-print">{t('{number} · due {date}', { number: i.number, date: day(i.dueDate) })}</p>
                <p className="amount">{money(i.outstandingMinor, i.currency)}{i.status !== 'void' && i.paidMinor > 0 && <span className="muted">{' '}{t('left of {amount}', { amount: money(i.amountMinor, i.currency) })}</span>}</p>
                {i.doNotPayAgain && i.openPayment && (
                  <div className="notice" role="status">
                    <b>{t('Do not pay again yet.')}</b>
                    <p>{i.openPayment.status === 'needs_reconciliation' ? t('We received a payment message we need to check by hand.') : t('Your payment is still being confirmed.')}{' '}{t('If money has left your account, it will not be lost. Quote this reference if you contact the school:')}{' '}<code>{i.openPayment.providerRef}</code></p>
                    {i.openPayment.case?.note && <p>{t('Update from the school')}{i.openPayment.case.owner ? ` (${i.openPayment.case.owner})` : ''}: {i.openPayment.case.note}{i.openPayment.case.eta ? t(' Expected by {date}.', { date: day(i.openPayment.case.eta) }) : ''}</p>}
                    <p className="small-print">{t('Started {date}.', { date: fmtTime(i.openPayment.createdAt) })}</p>
                  </div>
                )}
                {i.openPayment?.status === 'initiated' && <Link className="btn secondary" to={`/pay/${i.openPayment.id}`}>{t('Continue or cancel payment')}</Link>}
                {(i.canUpi || i.canPay) && (
                  <div className="row tight">
                    {i.canUpi && <button className="btn" disabled={act.busy} onClick={() => pay(i, 'upi')}>{t('Pay {amount} by UPI', { amount: money(i.outstandingMinor, i.currency) })}</button>}
                    {i.canPay && <button className={i.canUpi ? 'btn secondary' : 'btn'} disabled={act.busy} onClick={() => pay(i, 'pay')}>{t('Pay {amount} online', { amount: money(i.outstandingMinor, i.currency) })}</button>}
                  </div>
                )}
                {i.payBlockedReason === 'not_authorised' && <p className="muted small-print">{t('Your account can see this fee but is not set up to pay it. Ask the school office.')}</p>}
                {i.payments.filter((p) => p.status === 'settled').map((p) => (
                  <p key={p.id} className="small-print">{t('Paid {amount} on {date}', { amount: money(p.amountMinor, i.currency), date: day(p.updatedAt.slice(0, 10)) })}{p.refundedMinor > 0 && <>{' '}{t('· refunded {amount}', { amount: money(p.refundedMinor, i.currency) })}</>} · <Link className="link" to={`/receipts/${p.receiptId}`}>{t('Receipt {receiptNumber}', { receiptNumber: p.receiptNumber })}</Link></p>
                ))}
                {i.payments.some((p) => p.status === 'failed') && <p className="muted small-print">{t('{n} earlier attempt(s) did not complete.', { n: i.payments.filter((p) => p.status === 'failed').length })}</p>}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="muted small-print"><button className="linklike" onClick={reload}>{t('Refresh')}</button></p>
    </>
  );
}

function UtrForm({ id, onDone }: { id: string; onDone: () => void }) {
  const act = useAction();
  const submit = (e: FormEvent) => { e.preventDefault(); act.run(async () => { await api('POST', `/guardian/payments/${id}/claim`, { utr: val(e, 'utr') }); onDone(); }); };
  return (
    <form className="grid-form" onSubmit={submit}>
      <label>{t('After paying, enter the UPI transaction ID (UTR)')}<input name="utr" required minLength={8} maxLength={30} pattern="[A-Za-z0-9]+" autoComplete="off" inputMode="text" aria-describedby="utr-h" /></label>
      <p id="utr-h" className="muted small-print">{t('Find it in your UPI app under payment details. This does not mark the fee paid; it tells the office what to look for.')}</p>
      <button className="btn" disabled={act.busy}>{t('I have paid')}</button>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
    </form>
  );
}

/** Sandbox hosted checkout. A real provider's page replaces this; the return state is still read from the server, never assumed. */
export function Checkout({ id }: { id: string }) {
  type P = { method: string; upi: { uri: string; vpa: string; payee: string } | null; id: string; status: string; amountMinor: number; currency: string; providerRef: string; receiptId: string | null; receiptNumber: string | null; sandbox: boolean };
  const { data, error, reload } = useApi<P>(`/guardian/payments/${id}`);
  const act = useAction();
  useEffect(() => {
    if (!data || !['initiated', 'processing'].includes(data.status)) return;
    const t = setInterval(reload, 4000);
    return () => clearInterval(t);
  }, [data?.status, reload]);
  if (error && !data) return <Status kind="error">{error}</Status>;
  if (!data) return <Loading />;
  const send = (outcome: string) => act.run(async () => { await api('POST', `/guardian/payments/${id}/sandbox`, { outcome }); reload(); });
  const cancel = () => act.run(async () => { await api('POST', `/guardian/payments/${id}/cancel`); reload(); });
  return (
    <>
      <PageHead title="Payment" sub={t('Reference {providerRef}', { providerRef: data.providerRef })} />
      <div className="panel stack">
        <p className="amount">{money(data.amountMinor, data.currency)}</p>
        <p role="status"><Badge k={data.status} map={PAY} /></p>
        {data.upi && (
          <div className="stack">
            <Qr value={data.upi.uri} label={t('UPI QR for {amount} to {payee}', { amount: money(data.amountMinor, data.currency), payee: data.upi.payee })} />
            <p className="small-print">{t('Scan with any UPI app, or')}{' '}<a className="link" href={data.upi.uri}>{t('open your UPI app')}</a>{' '}{t('on this phone. Pay to')}{' '}<b>{data.upi.payee}</b> (<code>{data.upi.vpa}</code>{t('). The amount and reference are filled in; do not change them.')}</p>
            <UtrForm id={id} onDone={reload} />
          </div>
        )}
        {data.method === 'upi' && data.status === 'processing' && <div className="notice"><b>{t('Do not pay again yet.')}</b><p>{t('You told us you paid. The school office will check its bank statement and confirm. It is marked paid, and your receipt appears, only after that.')}</p></div>}
        {data.status === 'settled' && <p>{t('Thank you.')}{' '}<Link className="link" to={`/receipts/${data.receiptId}`}>{t('View receipt {receiptNumber}', { receiptNumber: data.receiptNumber })}</Link></p>}
        {data.method !== 'upi' && data.status === 'processing' && <div className="notice"><b>{t('Do not pay again yet.')}</b><p>{t('The bank has not confirmed this payment. This page updates by itself.')}</p></div>}
        {data.status === 'needs_reconciliation' && <div className="notice"><b>{t('Do not pay again yet.')}</b><p>{t('The school will check this payment and update you. Keep the reference above.')}</p></div>}
        {data.status === 'failed' && <p>{t('This payment did not complete, so nothing was charged to the school. You can go back and try again.')}</p>}
        {data.sandbox && data.method !== 'upi' && ['initiated', 'processing'].includes(data.status) && (
          <fieldset className="sandbox"><legend>{t('Test provider (no real money)')}</legend>
            <p className="muted small-print">{t('A real provider would show its own page here. Choose what it should report back.')}</p>
            <div className="row">
              <button className="btn" disabled={act.busy} onClick={() => send('settled')}>{t('Report success')}</button>
              <button className="btn secondary" disabled={act.busy} onClick={() => send('processing')}>{t('Report “still processing”')}</button>
              <button className="btn secondary" disabled={act.busy} onClick={() => send('failed')}>{t('Report failure')}</button>
            </div>
          </fieldset>
        )}
        {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
        <div className="row">
          {data.status === 'initiated' && <button className="btn secondary" disabled={act.busy} onClick={cancel}>{t('I did not pay, cancel this')}</button>}
          <Link className="btn secondary" to="/fees">{t('Back to fees')}</Link>
        </div>
      </div>
    </>
  );
}

/* ================= Receipt (also the print layout) ================= */
export function Receipt({ id }: { id: string }) {
  const { data, error } = useApi<{ number: string; amountMinor: number; currency: string; issuedAt: string; snapshot: Record<string, string | null>; refunds: { amountMinor: number; reason: string; at: string }[]; refundedMinor: number; verifyUrl: string }>(`/receipts/${id}`);
  if (error && !data) return <Status kind="error">{error}</Status>;
  if (!data) return <Loading />;
  const s = data.snapshot;
  return (
    <>
      <PageHead title={t('Receipt {number}', { number: data.number })}><a className="btn" href={`/api/v1/receipts/${id}/pdf`} target="_blank" rel="noreferrer">{t('Download PDF')}</a><button className="btn secondary" onClick={() => window.print()}>{t('Print')}</button></PageHead>
      <article className="paper" aria-label={t('Receipt {number}', { number: data.number })}>
        <header><h2>{s.institution}</h2><p className="muted">{t('Payment receipt')}</p></header>
        <dl className="facts">
          <div><dt>{t('Receipt number')}</dt><dd>{data.number}</dd></div>
          <div><dt>{t('Date and time')}</dt><dd>{fmtTime(data.issuedAt)}</dd></div>
          <div><dt>{t('Learner')}</dt><dd>{s.learner}</dd></div>
          {s.payer && <div><dt>{t('Paid by')}</dt><dd>{s.payer}</dd></div>}
          <div><dt>{t('For')}</dt><dd>{s.description} ({s.invoice})</dd></div>
          <div><dt>{t('Method')}</dt><dd>{t(METHOD[s.method ?? ''] ?? s.method ?? '')}</dd></div>
          {s.utr && <div><dt>{t('UPI transaction ID')}</dt><dd><code>{s.utr}</code></dd></div>}
          {s.reference && <div><dt>{t('Office reference')}</dt><dd>{s.reference}</dd></div>}
          {s.providerRef && <div><dt>{t('Transaction reference')}</dt><dd><code>{s.providerRef}</code></dd></div>}
        </dl>
        <p className="amount total">{money(data.amountMinor, data.currency)} <span className="muted">{t('paid')}</span></p>
        {data.refunds.length > 0 && (
          <section><h3>{t('Refunds recorded')}</h3>
            <ul className="plain-rows">{data.refunds.map((r, n) => <li key={n}><span>{day(r.at.slice(0, 10))} · {r.reason}</span><b>−{money(r.amountMinor, data.currency)}</b></li>)}</ul>
            <p className="muted small-print">{t('This receipt is not changed by a refund. Net paid: {amount}.', { amount: money(data.amountMinor - data.refundedMinor, data.currency) })}</p>
          </section>
        )}
        <div className="verify"><Qr value={data.verifyUrl} label={t('Scan to check this receipt is genuine')} size={110} /><p className="muted small-print">{t('Scan to check this receipt is genuine.')}</p></div>
      </article>
    </>
  );
}

const METHOD: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank_transfer: 'Bank transfer', cheque: 'Cheque', other: 'Other', card: 'Card', online: 'Online' };

/* ================= Staff: invoices ================= */
type SInvoice = { id: string; number: string; description: string; currency: string; amountMinor: number; paidMinor: number; dueDate: string; learner: string; status: string; openPayment: string | null };
const FILTERS = ['all', 'overdue', 'due', 'partial', 'paid', 'void'];

export function StaffFees({ canEdit, currency, head = true }: { canEdit: boolean; currency: string; head?: boolean }) {
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const { data, loading, error, reload } = useApi<{ invoices: SInvoice[]; counts: Record<string, number>; total: number }>('/fees/invoices');
  const learners = useApi<{ learners: { id: string; name: string; external_id: string | null }[] }>(canEdit ? '/learners' : null);
  const act = useAction();
  const create = (e: FormEvent) => {
    e.preventDefault();
    const f = e.currentTarget as HTMLFormElement;
    act.run(async () => {
      await api('POST', '/fees/invoices', { learnerId: val(e, 'learner'), description: val(e, 'description'), kind: val(e, 'kind'), amountMinor: toMinor(val(e, 'amount'), currency), dueDate: val(e, 'due') });
      f.reset(); reload(); return t('Invoice created.');
    });
  };
  const needle = q.trim().toLowerCase();
  const rows = (data?.invoices ?? []).filter((i) => (filter === 'all' || i.status === filter) && (!needle || `${i.learner} ${i.number} ${i.description}`.toLowerCase().includes(needle)));
  return (
    <>
      {head && <PageHead title="Fees" sub="Invoices, payments and receipts for this institution."><Link className="btn secondary" to="/fee-slips">{t('Fee slips')}</Link></PageHead>}
      {canEdit && (
        <details className="import" open={!data?.total}>
          <summary>{t('Create an invoice')}</summary>
          <form className="grid-form" onSubmit={create}>
            <LearnerSelect name="learner" label={t('Learner')} learners={learners.data?.learners ?? []} />
            <label>{t('Description')}<input name="description" required minLength={2} maxLength={200} placeholder={t('Term 1 tuition')} /></label>
            <label>{t('Type')}<select name="kind" defaultValue="tuition"><option value="tuition">{t('Tuition')}</option><option value="admission">{t('Admission')}</option><option value="exam">{t('Exam')}</option><option value="transport">{t('Transport')}</option><option value="other">{t('Other')}</option></select></label>
            <label>{t('Amount ({currency})', { currency })}<input name="amount" type="number" inputMode="decimal" min="0.01" step={1 / 10 ** digits(currency)} required /></label>
            <label>{t('Due date')}<input name="due" type="date" required /></label>
            <button className="btn" disabled={act.busy}>{t('Create invoice')}</button>
          </form>
        </details>
      )}
      {canEdit && <><BulkInvoice currency={currency} onDone={reload} /><FeeSettings currency={currency} /></>}
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {!!data?.total && <div className="list-tools"><label className="sr" htmlFor="iq">{t('Search invoices')}</label>
        <input id="iq" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search by learner, invoice number or description')} autoComplete="off" /></div>}
      <div className="toolbar" role="group" aria-label={t('Filter by status')}>
        {FILTERS.map((f) => <button key={f} className={`chip${filter === f ? ' on' : ''}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f === 'all' ? t('All') : INV[f].word} <span className="muted">{f === 'all' ? data?.total ?? 0 : data?.counts[f] ?? 0}</span></button>)}
      </div>
      {loading && !data ? <Loading /> : error && !data ? <Status kind="error">{error}</Status> : !rows.length ? <Empty title={data?.total ? t('No invoices match this filter') : t('No invoices yet')} hint={canEdit && !data?.total ? t('Create the first invoice above.') : undefined} /> : (
        <div className="scroll" tabIndex={0}>
          <table className="table">
            <caption>{t('{n} invoice', { n: rows.length })}{rows.length === 1 ? '' : 's'}</caption>
            <thead><tr><th>{t('Invoice')}</th><th>{t('Learner')}</th><th>{t('Due')}</th><th className="num">{t('Amount')}</th><th className="num">{t('Paid')}</th><th>{t('Status')}</th><th><span className="sr">{t('Actions')}</span></th></tr></thead>
            <tbody>{rows.map((i) => <InvoiceRow key={i.id} i={i} canEdit={canEdit} onDone={reload} />)}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

function InvoiceRow({ i, canEdit, onDone }: { i: SInvoice; canEdit: boolean; onDone: () => void }) {
  const [open, setOpen] = useState<null | 'pay' | 'void' | 'history'>(null);
  const [method, setMethod] = useState('cash');
  const [done, setDone] = useState<{ id: string; number: string } | null>(null);
  const act = useAction();
  const left = i.amountMinor - i.paidMinor;
  const counter = useApi<{ uri: string; payee: string; vpa: string; reference: string }>(open === 'pay' && method === 'upi' ? `/fees/invoices/${i.id}/upi` : null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    act.run(async () => {
      if (open === 'pay') {
        const r = await api<{ receiptId: string; receiptNumber: string }>('POST', `/fees/invoices/${i.id}/payments/manual`, { method, amountMinor: toMinor(val(e, 'amount'), i.currency), reference: val(e, 'ref') });
        setOpen(null); setDone({ id: r.receiptId, number: r.receiptNumber }); onDone(); return t('Recorded. Receipt {receiptNumber} issued.', { receiptNumber: r.receiptNumber });
      }
      await api('POST', `/fees/invoices/${i.id}/void`, { reason: val(e, 'reason') });
      setOpen(null); onDone(); return t('Invoice cancelled.');
    });
  };
  const toggle = (k: 'pay' | 'void' | 'history') => setOpen(open === k ? null : k);
  return (
    <>
      <tr>
        <td><b>{i.number}</b><br /><span className="muted">{i.description}</span></td>
        <td>{i.learner}</td><td className="nw">{day(i.dueDate)}</td>
        <td className="num">{money(i.amountMinor, i.currency)}</td><td className="num">{money(i.paidMinor, i.currency)}</td>
        <td><Badge k={i.status} />{i.openPayment && <div className="small-print">{t('Online or UPI payment:')}{' '}{PAY[i.openPayment]?.word.toLowerCase()}</div>}</td>
        <td>
          <div className="row tight">
            {canEdit && i.status !== 'paid' && i.status !== 'void' && <button className="btn secondary" onClick={() => toggle('pay')} aria-expanded={open === 'pay'}>{t('Record payment')}</button>}
            {canEdit && i.status !== 'paid' && i.status !== 'void' && i.paidMinor === 0 && <button className="btn secondary" onClick={() => toggle('void')} aria-expanded={open === 'void'}>{t('Cancel')}</button>}
            {i.status !== 'void' && i.paidMinor > 0 && <button className="btn secondary" onClick={() => toggle('history')} aria-expanded={open === 'history'}>{t('Payments')}</button>}
          </div>
        </td>
      </tr>
      {open === 'history' && <tr><td colSpan={7}><PaymentsPanel invoiceId={i.id} canEdit={canEdit} currency={i.currency} onDone={onDone} /></td></tr>}
      {(open === 'pay' || open === 'void') && (
        <tr><td colSpan={7}>
          <form className="grid-form" onSubmit={submit}>
            {open === 'pay' ? (<>
              <label>{t('Method')}<select name="method" value={method} onChange={(e) => setMethod(e.target.value)}><option value="cash">{t('Cash')}</option>{i.currency === 'INR' && <option value="upi">{t('UPI (show QR)')}</option>}<option value="bank_transfer">{t(i.currency === 'USD' ? 'Bank transfer (ACH or wire)' : 'Bank transfer')}</option><option value="cheque">{t(i.currency === 'USD' ? 'Check' : 'Cheque')}</option><option value="other">{t('Other')}</option></select></label>
              <label>{t('Amount received ({currency})', { currency: i.currency })}<input name="amount" type="number" step={1 / 10 ** digits(i.currency)} min="0.01" required defaultValue={left / 10 ** digits(i.currency)} /></label>
              <label>{method === 'upi' ? t('UPI transaction ID (UTR) from your bank app') : t(i.currency === 'USD' ? 'Reference (deposit slip, check number, ACH trace)' : 'Reference (slip, UTR, cheque no.)')}<input name="ref" required minLength={2} maxLength={80} /></label>
              {method === 'upi' && (
                <div className="stack">
                  {counter.error && <Status kind="error">{counter.error}</Status>}
                  {counter.data && <><Qr value={counter.data.uri} label={t('UPI QR for {amount}', { amount: money(left, i.currency) })} size={200} /><p className="small-print">{t('Ask the payer to scan. Pay to')}{' '}<b>{counter.data.payee}</b> (<code>{counter.data.vpa}</code>{t('). Record the payment only after the money shows in your bank app.')}</p></>}
                </div>
              )}
            </>) : <label>{t('Reason for cancelling')}<input name="reason" required minLength={3} maxLength={300} /></label>}
            <button className="btn" disabled={act.busy}>{open === 'pay' ? t('Record and issue receipt') : t('Cancel invoice')}</button>
          </form>
        </td></tr>
      )}
      {act.msg && <tr><td colSpan={7}><Status kind={act.msg.kind}>{act.msg.text}</Status>{done && act.msg.kind === 'ok' && <p><Link className="btn" to={`/receipts/${done.id}`}>{t('Open receipt {number} to print', { number: done.number })}</Link></p>}</td></tr>}
    </>
  );
}

function PaymentsPanel({ invoiceId, canEdit, currency, onDone }: { invoiceId: string; canEdit: boolean; currency: string; onDone: () => void }) {
  const { data, loading, reload } = useApi<{ payments: Payment[] }>(`/fees/invoices/${invoiceId}/payments`);
  const [ask, setAsk] = useState<string | null>(null);
  const act = useAction();
  if (loading && !data) return <Loading />;
  const submit = (e: FormEvent, id: string) => { e.preventDefault(); act.run(async () => { await api('POST', `/fees/payments/${id}/refund`, { amountMinor: toMinor(val(e, 'amount'), currency), reason: val(e, 'reason') }); setAsk(null); reload(); onDone(); return t('Sent to the owner for approval. Nothing changes until it is approved.'); }); };
  return (
    <div className="stack">
      <ul className="plain-rows">
        {data?.payments.filter((p) => p.status !== 'failed').map((p) => (
          <li key={p.id}><span>{t(METHOD[p.method] ?? p.method)} · <Badge k={p.status} map={PAY} /> · {money(p.amountMinor, currency)}{p.refundedMinor > 0 && t(' (refunded {amount})', { amount: money(p.refundedMinor, currency) })}{p.receiptId && <> · <Link className="link" to={`/receipts/${p.receiptId}`}>{p.receiptNumber}</Link></>}</span>
            {canEdit && p.status === 'settled' && <button className="btn secondary" onClick={() => setAsk(ask === p.id ? null : p.id)}>{t('Reverse or refund')}</button>}
            {ask === p.id && (
              <form className="grid-form" onSubmit={(e) => submit(e, p.id)}>
                <p className="muted small-print">{t('Use this for money paid back, and also to cancel a payment typed in by mistake. The owner approves it and the receipt stays on record.')}</p>
                <label>{t('Amount to reverse ({currency})', { currency })}<input name="amount" type="number" min="0.01" step={1 / 10 ** digits(currency)} required max={(p.amountMinor - p.refundedMinor) / 10 ** digits(currency)} /></label>
                <label>{t('Reason')}<input name="reason" required minLength={3} maxLength={300} /></label>
                <button className="btn" disabled={act.busy}>{t('Send for approval')}</button>
              </form>
            )}
          </li>
        ))}
      </ul>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
    </div>
  );
}

/* ================= Staff: refund approvals ================= */
type Refund = { id: string; amountMinor: number; reason: string; createdAt: string; requestedBy: string; currency: string; invoice: string; learner: string; status: string; decisionNote: string | null; decidedBy: string | null };
export function Refunds({ canDecide }: { canDecide: boolean }) {
  const { data, loading, error, reload } = useApi<{ refunds: Refund[] }>('/fees/refunds');
  const act = useAction();
  if (loading && !data) return <Loading />;
  if (error && !data) return <Status kind="error">{error}</Status>;
  const decide = (e: FormEvent, id: string, decision: string) => { e.preventDefault(); act.run(async () => { await api('POST', `/fees/refunds/${id}/decide`, { decision, note: val(e, 'note') }); reload(); return decision === 'approved' ? t('Approved and recorded. If money was received, pay it back the way it came.') : t('Rejected.'); }); };
  return (
    <>
      <PageHead title="Refunds" sub="Finance requests a refund; the owner approves it. An approved refund is recorded against the receipt, which itself never changes. Paying the money back is done outside SchoolKick." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {!data?.refunds.length ? <Empty title={t('No refund requests')} hint={t('Request one from a paid invoice under Fees, then Payments.')} /> : (
        <ul className="cards wide">{data.refunds.map((r) => (
          <li key={r.id} className="card static">
            <div className="split"><b>{r.learner}</b><span className={`pill ${r.status === 'approved' ? 'ok' : r.status === 'rejected' ? 'muted' : 'info'}`}><i aria-hidden="true">{r.status === 'approved' ? '✓' : r.status === 'rejected' ? '×' : '…'}</i>{r.status === 'pending' ? t('Waiting for approval') : r.status === 'approved' ? t('Approved') : t('Rejected')}</span></div>
            <p className="amount">{money(r.amountMinor, r.currency)}</p>
            <p className="muted small-print">{t('{invoice} · requested by {requestedBy} · {date}', { invoice: r.invoice, requestedBy: r.requestedBy, date: fmtTime(r.createdAt) })}</p>
            <p>{r.reason}</p>
            {r.decidedBy && <p className="small-print">{r.status === 'approved' ? t('Approved') : t('Rejected')}{' '}{t('by {decidedBy}: {decisionNote}', { decidedBy: r.decidedBy, decisionNote: r.decisionNote })}</p>}
            {canDecide && r.status === 'pending' && (
              <form className="grid-form" onSubmit={(e) => decide(e, r.id, (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') ?? 'rejected')}>
                <label>{t('Note')}<input name="note" required minLength={3} maxLength={300} /></label>
                <div className="row tight"><button className="btn" value="approved" disabled={act.busy}>{t('Approve')}</button><button className="btn secondary" value="rejected" disabled={act.busy}>{t('Reject')}</button></div>
              </form>
            )}
          </li>
        ))}</ul>
      )}
    </>
  );
}

/* ================= Staff: payment settings and bulk invoices ================= */
export function FeeSettings({ currency }: { currency: string }) {
  const s = useApi<{ upiId: string | null; upiName: string | null; gateway: boolean }>('/fees/settings');
  const act = useAction();
  const save = (e: FormEvent) => { e.preventDefault(); act.run(async () => { await api('PUT', '/fees/settings', { upiId: val(e, 'upi') || null, upiName: val(e, 'name') || null }); s.reload(); return t('Saved.'); }); };
  if (!s.data) return null;
  return (
    <details className="import">
      <summary>{t('Payment methods')}</summary>
      <p className="muted small-print">{t('Cash at the office is always on and issues a receipt.')}{' '}{s.data.gateway ? t('An online payment provider is connected.') : t('No online payment provider is connected, which is fine.')}{' '}{currency === 'INR' && t('Add your school’s UPI ID to let families and the office show a payment QR.')}</p>
      {currency === 'INR' && <form className="grid-form" onSubmit={save}>
        <label>{t('UPI ID')}<input name="upi" defaultValue={s.data.upiId ?? ''} placeholder={t('school@bank')} maxLength={100} autoComplete="off" /></label>
        <label>{t('Name shown in the UPI app')}<input name="name" defaultValue={s.data.upiName ?? ''} maxLength={60} /></label>
        <button className="btn" disabled={act.busy}>{t('Save')}</button>
        {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      </form>}
    </details>
  );
}

export function BulkInvoice({ currency, onDone }: { currency: string; onDone: () => void }) {
  const classes = useApi<{ classes: { id: string; name: string; learners: number }[] }>('/fees/classes');
  const act = useAction();
  const go = async (e: FormEvent) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const v = Object.fromEntries(['class', 'description', 'kind', 'amount', 'due'].map((k) => [k, val(e, k)])) as Record<string, string>;   // read before the question: the event is gone after it
    const n = classes.data?.classes.find((c) => c.id === v['class']);
    if (!(await confirmDialog(`Create this invoice for all ${n?.learners ?? ''} learners in ${n?.name}?`, 'Create invoices'))) return;
    act.run(async () => { const r = await api<{ created: number }>('POST', '/fees/invoices/bulk', { classId: v['class'], description: v['description'], kind: v['kind'], amountMinor: toMinor(v['amount'], currency), dueDate: v['due'] }); onDone(); return t('{created} invoices created.', { created: r.created }); });
  };
  return (
    <details className="import">
      <summary>{t('Invoice a whole class')}</summary>
      <form className="grid-form" onSubmit={go}>
        <label>{t('Class')}<select name="class" required defaultValue=""><option value="" disabled>{t('Choose…')}</option>{classes.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.learners})</option>)}</select></label>
        <label>{t('Description')}<input name="description" required minLength={2} maxLength={200} /></label>
        <label>{t('Type')}<select name="kind" defaultValue="tuition"><option value="tuition">{t('Tuition')}</option><option value="admission">{t('Admission')}</option><option value="exam">{t('Exam')}</option><option value="transport">{t('Transport')}</option><option value="other">{t('Other')}</option></select></label>
        <label>{t('Amount each ({currency})', { currency })}<input name="amount" type="number" min="0.01" step={1 / 10 ** digits(currency)} required /></label>
        <label>{t('Due date')}<input name="due" type="date" required /></label>
        <button className="btn" disabled={act.busy}>{t('Create invoices')}</button>
        {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      </form>
    </details>
  );
}

/* ================= Staff: reconciliation queue ================= */
type RItem = { method: string; utr: string | null; id: string; status: string; amountMinor: number; currency: string; providerRef: string; createdAt: string; updatedAt: string; invoice: string; learner: string; payer: string | null; reason: string | null; case: { note: string | null; eta: string | null; owner: string | null } | null };
const REASON: Record<string, string> = { amount_mismatch: 'Amount from the provider did not match', failed_after_settled: 'Provider said failed after it had settled', provider_refunded: 'Provider reported a refund', provider_chargeback: 'Provider reported a chargeback' };

export function Reconciliation() {
  const { data, loading, error, reload } = useApi<{ items: RItem[]; note: string }>('/fees/reconciliation');
  if (loading && !data) return <Loading />;
  if (error && !data) return <Status kind="error">{error}</Status>;
  return (
    <>
      <PageHead title="Reconciliation" sub="Online payments that are not settled. Families are told not to pay again while an item is here." />
      {!data?.items.length ? <Empty title={t('Nothing to reconcile')} hint={t('Every online payment is either confirmed or failed.')} /> : (
        <ul className="cards wide">{data.items.map((p) => <ReconCard key={p.id} p={p} onDone={reload} />)}</ul>
      )}
    </>
  );
}

function ReconCard({ p, onDone }: { p: RItem; onDone: () => void }) {
  const act = useAction();
  const hours = Math.max(0, Math.round((Date.now() - new Date(p.createdAt).getTime()) / 3_600_000));
  const send = (action: string) => (e: FormEvent) => {
    e.preventDefault();
    act.run(async () => {
      await api('POST', `/fees/payments/${p.id}/resolve`, { action, note: val(e, 'note'), evidence: action === 'settle' ? val(e, 'evidence') : undefined, eta: action === 'case' ? val(e, 'eta') || undefined : undefined });
      onDone(); return t('Saved.');
    });
  };
  return (
    <li className="card static">
      <div className="split"><b>{p.learner}</b><Badge k={p.status} map={PAY} /></div>
      <p className="amount">{money(p.amountMinor, p.currency)}</p>
      <p className="muted small-print">{p.method === 'upi' ? t('UPI') : t('Online')} · {p.invoice} · {p.payer ?? t('unknown payer')}{' '}{t('· started')}{' '}{hours < 1 ? t('under an hour') : `${hours} h`}{' '}{t('ago · ref')}{' '}<code>{p.providerRef}</code></p>
      {p.utr && <p className="small-print"><b>{t('Payer says UTR:')}</b> <code>{p.utr}</code>{t('. Look for it on your bank statement, then confirm below.')}</p>}
      {p.reason && <p className="small-print"><b>{t('Why it is here:')}</b> {REASON[p.reason] ?? p.reason}</p>}
      {p.case?.note && <p className="small-print"><b>{t('Case note:')}</b> {p.case.note}{p.case.owner ? ` (${p.case.owner})` : ''}{p.case.eta ? t(', expected {date}', { date: day(p.case.eta) }) : ''}</p>}
      <details><summary className="link">{t('Update the family')}</summary>
        <form className="grid-form" onSubmit={send('case')}>
          <label>{t('Note the family will see')}<input name="note" required minLength={3} maxLength={300} /></label>
          <label>{t('Expected by')}<input name="eta" type="date" /></label>
          <button className="btn secondary" disabled={act.busy}>{t('Save update')}</button>
        </form>
      </details>
      <details><summary className="link">{t('Confirm money received')}</summary>
        <form className="grid-form" onSubmit={send('settle')}>
          <label>{t('Evidence (bank statement line, UTR)')}<input name="evidence" required minLength={3} maxLength={120} /></label>
          <label>{t('What you checked')}<input name="note" required minLength={3} maxLength={300} /></label>
          <button className="btn" disabled={act.busy}>{t('Mark paid and issue receipt')}</button>
        </form>
      </details>
      <details><summary className="link">{t('No money received')}</summary>
        <form className="grid-form" onSubmit={send('fail')}>
          <label>{t('What you checked')}<input name="note" required minLength={3} maxLength={300} /></label>
          <button className="btn secondary" disabled={act.busy}>{t('Mark as not paid')}</button>
        </form>
      </details>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
    </li>
  );
}
