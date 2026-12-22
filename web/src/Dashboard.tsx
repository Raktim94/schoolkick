import { pl, t } from './i18n';
import { money } from './money';
import { Link } from './router';
import { fmtDay } from './charts';
import { Empty, Loading, Status, useApi } from './ui';

/*
 * Dashboard parts. Design rules: one question per role; ruled "ledger" columns instead of boxed cards; tabular numerals so figures
 * line up; every figure is a link to the list behind it when that screen exists; meaning never rests on colour alone.
 */
type Summary = {
  today: string;
  money?: { collectedToday: number; collectedMonth: number; overdueCount: number; overdueMinor: number; toReconcile: number; refundsWaiting: number; concessionsWaiting: number; currency: string };
  approvals?: { marksToApprove: number; marksToRelease: number; admissionsToReview: number };
  admissions?: { byState: Record<string, number>; seats: number; held: number };
  year?: { year: { name: string; startsOn: string; endsOn: string } | null; term: { name: string; endsOn: string } | null };
  alerts?: { failedMessages: number; pendingMessages: number; emailConfigured: boolean };
  setup?: { key: string; label: string; to: string }[];
};

export const Figure = ({ label, value, note, to }: { label: string; value: string; note?: string; to?: string }) => {
  const inner = <><span className="fig-label">{label}</span><b className="fig-value">{value}</b>{note && <span className="fig-note">{note}</span>}</>;
  return <li className="fig">{to ? <Link to={to}>{inner}</Link> : <div>{inner}</div>}</li>;
};

type Task = { key: string; n: number; label: string; to?: string; soon?: string };

/** "Needs a decision": the queue a principal or registrar works through, most consequential first. Empty means all clear. */
function Decisions({ s }: { s: Summary }) {
  const m = s.money, a = s.approvals;
  const tasks: Task[] = [
    { key: 'refund', n: m?.refundsWaiting ?? 0, label: 'refund requests to decide', to: '/refunds' },
    { key: 'reconcile', n: m?.toReconcile ?? 0, label: 'payments that need reconciling', to: '/reconciliation' },
    { key: 'concession', n: m?.concessionsWaiting ?? 0, label: 'fee concessions to approve', to: '/fee-plans' },
    { key: 'marks', n: a?.marksToApprove ?? 0, label: 'mark sheets waiting for approval', to: '/marks' },
    { key: 'release', n: a?.marksToRelease ?? 0, label: 'approved results waiting to be released', to: '/marks' },
    { key: 'adm', n: a?.admissionsToReview ?? 0, label: 'admission applications to review', to: '/admissions' },
    { key: 'msg', n: s.alerts?.failedMessages ?? 0, label: 'messages that failed to send', to: '/messages' },
  ].filter((t) => t.n > 0);
  return (
    <section className="queue" aria-labelledby="dec-h">
      <h2 id="dec-h">{t('Needs a decision')}</h2>
      {!tasks.length ? <p className="allclear"><span aria-hidden="true">✓</span>{' '}{t('Nothing is waiting for you.')}</p> : (
        <ol>{tasks.map((task) => (
          <li key={task.key}>
            {task.to ? <Link to={task.to}><b className="qn">{task.n}</b><span>{t(task.label)}</span><span className="go" aria-hidden="true">{t('Open')}</span></Link>
              : <div><b className="qn">{task.n}</b><span>{t(task.label)}</span><span className="muted soon">{t(task.soon ?? '')}</span></div>}
          </li>))}
        </ol>)}
    </section>
  );
}

function Setup({ items }: { items: { key: string; label: string }[] }) {
  if (!items.length) return null;
  return (
    <section className="setup" aria-labelledby="set-h">
      <h2 id="set-h">{t('Also to set up')}</h2>
      <ul>{items.map((i) => <li key={i.key}>{i.label}</li>)}</ul>
    </section>
  );
}

/** Top of the owner / registrar / finance dashboards. */
export function StaffBrief({ role }: { role: 'owner' | 'registrar' | 'finance' }) {
  const { data: s, error, loading } = useApi<Summary>('/dashboard/summary');
  if (!s) return error ? <Status kind="error">{error}</Status> : <Loading />;
  const m = s.money, adm = s.admissions, cur = m?.currency ?? 'USD';
  const dueDays = s.year?.term ? Math.max(0, Math.round((Date.parse(s.year.term.endsOn) - Date.parse(s.today)) / 86_400_000)) : null;
  return (
    <div className={loading ? 'dim' : ''}>
      {s.year && (
        <p className="context" aria-label={t('Academic context')}>
          {s.year.year ? <>{t('Academic year')}{' '}<b>{s.year.year.name}</b>{s.year.term ? <> · {s.year.term.name}{dueDays !== null && <>{' '}{t('· {dueDays} day', { dueDays })}{dueDays === 1 ? '' : 's'}{' '}{t('left')}</>}</> : null}</> : t('No active academic year')}
        </p>)}
      <ul className="figs" aria-label={t('Key figures')}>
        {m && <Figure label={t('Collected today')} value={money(m.collectedToday, cur)} note={t('{amount} this month', { amount: money(m.collectedMonth, cur) })} to="/fees" />}
        {m && <Figure label={t('Overdue')} value={money(m.overdueMinor, cur)} note={pl('{n} invoice', '{n} invoices', m.overdueCount)} to="/fees" />}
        {adm && role !== 'finance' && <Figure label={t('Seats held')} value={t('{held} of {seats}', { held: adm.held, seats: adm.seats })} note={t('{n} on waitlist', { n: adm.byState.waitlisted ?? 0 })} />}
        {s.alerts && role !== 'finance' && <Figure label={t('Messages')} value={s.alerts.emailConfigured ? t('{n} queued', { n: s.alerts.pendingMessages }) : t('Email off')} note={s.alerts.emailConfigured ? t('{n} failed', { n: s.alerts.failedMessages }) : t('Set SMTP_URL to send')} />}
      </ul>
      <Decisions s={s} />
      {s.setup && <Setup items={s.setup} />}
    </div>
  );
}

type Day = { today: string; lessons: { id: string; class: string; classId: string; subject: string | null; room: string | null; startsAt: string; endsAt: string; period: string; changed: boolean; substitute_id: string | null }[];
  unmarked: { id: string; name: string; learners: number; marked: number }[]; marksToEnter: { id: string; name: string; class: string; entered: number; learners: number }[] };

/** Teacher: the day's lessons in order. What needs doing is the worklist above it. */
export function TeacherDay() {
  const { data, error } = useApi<Day>('/dashboard/teacher');
  if (!data) return error ? <Status kind="error">{error}</Status> : <Loading />;
  return (
    <div className="teacher-day">
      {data.lessons.length > 0 && <section aria-labelledby="lessons-h">
        <h2 id="lessons-h">{t('Your lessons today')}</h2>
        {(
          <ol className="lessons">{data.lessons.map((l) => (
            <li key={l.id}><time>{l.startsAt}<span className="sr">{' '}{t('to {endsAt}', { endsAt: l.endsAt })}</span></time>
              <Link to={`/classes/${l.classId}`}><b>{l.class}</b><span className="muted">{[l.subject, l.room].filter(Boolean).join(' · ') || l.period}</span></Link>
              {l.changed && <span className="tag">{t('Cover')}</span>}</li>))}
          </ol>)}
      </section>}
    </div>
  );
}

export { Empty, fmtDay };
