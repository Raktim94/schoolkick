import { t } from './i18n';
import { fmtDay } from './charts';
import { money } from './money';
import { Link } from './router';
import { Loading, Status, useApi } from './ui';

type Item = { id: string; kind: string; urgency: 1 | 2 | 3; to: string; name?: string; detail?: string; count?: number; amountMinor?: number; currency?: string; learnerId?: string; overdue?: boolean; date?: string };

/** The words for one row. The server says what is waiting; the wording lives here so it is translated. `go` is the single action. */
function describe(i: Item): { text: string; go: string; qn?: number } {
  const n = i.count ?? 0, name = i.name ?? '', cur = i.currency ?? 'INR';
  switch (i.kind) {
    case 'attendance': return { text: t('Take attendance for {name}: {n} not marked', { name, n }), go: t('Take attendance') };
    case 'marks': return { text: t('Enter marks for {name} ({detail}): {n} to go', { name, detail: i.detail ?? '', n }), go: t('Enter marks') };
    case 'replies': return { text: t('parent messages to read'), go: t('Open'), qn: n };
    case 'notices': return { text: t(i.count && i.count > 1 ? 'notices waiting' : 'notice waiting'), go: t('Open'), qn: n };
    case 'unsettled': return { text: t('online payments not settled yet'), go: t('Open'), qn: n };
    case 'refunds': return { text: t('refund requests waiting for a decision'), go: t('Open'), qn: n };
    case 'overdue': return { text: t('overdue invoices, {amount} unpaid', { amount: money(i.amountMinor ?? 0, cur) }), go: t('Open'), qn: n };
    case 'fees-due': return { text: t(i.overdue ? '{name}: {amount} due, overdue' : '{name}: {amount} due', { name, amount: money(i.amountMinor ?? 0, cur) }), go: t('Pay') };
    case 'report-card': return { text: t('New report card for {name}', { name }), go: t('Read') };
    case 'receipt': return { text: t('Receipt for {name}', { name }), go: t('Receipt') };
    case 'event': return { text: t(n ? '{name}, {date}. Tell the school if you will come.' : '{name}, {date}', { name, date: i.date ? fmtDay(i.date, { weekday: 'short', month: 'short', day: 'numeric' }) : '' }), go: t(n ? 'Answer' : 'Open') };
    default: return { text: name, go: t('Open') };
  }
}

/**
 * "Needs you today": one row per job, most urgent first, each one tap to the screen where it is done.
 * An empty list is shown as true: nothing is made up to fill the screen.
 */
export function Worklist({ role, learnerId }: { role: 'teacher' | 'finance' | 'guardian'; learnerId?: string }) {
  const { data, error } = useApi<{ items: Item[] }>(`/dashboard/worklist?role=${role}`);
  if (!data) return error ? <Status kind="error">{error}</Status> : <Loading />;
  // Rows about one child belong to that child; rows about the whole family (events, notices) always show.
  const items = data.items.filter((i) => !learnerId || !i.learnerId || i.learnerId === learnerId);
  return (
    <section className="queue" aria-labelledby="wl-h">
      <h2 id="wl-h">{t('Needs you today')}</h2>
      {!items.length ? <p className="allclear"><span aria-hidden="true">✓</span> {t('Nothing needs you today.')}</p> : (
        <ol>{items.map((i) => { const d = describe(i); return (
          <li key={i.id} className={`u${i.urgency}`}>
            <Link to={i.to} className={d.qn === undefined ? 'noqn' : undefined}>{d.qn !== undefined && <b className="qn">{d.qn}</b>}<span>{d.text}</span><span className="go">{d.go}</span></Link>
          </li>); })}
        </ol>)}
    </section>
  );
}
