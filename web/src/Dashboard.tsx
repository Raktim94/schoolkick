import { money } from './Fees';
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
    { key: 'concession', n: m?.concessionsWaiting ?? 0, label: 'fee concessions to approve', soon: 'screen planned (#28)' },
    { key: 'marks', n: a?.marksToApprove ?? 0, label: 'mark sheets waiting for approval', soon: 'screen planned (#25)' },
    { key: 'release', n: a?.marksToRelease ?? 0, label: 'approved results waiting to be released', soon: 'screen planned (#25)' },
    { key: 'adm', n: a?.admissionsToReview ?? 0, label: 'admission applications to review', soon: 'screen planned (#27)' },
    { key: 'msg', n: s.alerts?.failedMessages ?? 0, label: 'messages that failed to send', soon: 'screen planned (#30)' },
  ].filter((t) => t.n > 0);
  return (
    <section className="queue" aria-labelledby="dec-h">
      <h2 id="dec-h">Needs a decision</h2>
      {!tasks.length ? <p className="allclear"><span aria-hidden="true">✓</span> Nothing is waiting for you.</p> : (
        <ol>{tasks.map((t) => (
          <li key={t.key}>
            {t.to ? <Link to={t.to}><b className="qn">{t.n}</b><span>{t.label}</span><span className="go" aria-hidden="true">Open</span></Link>
              : <div><b className="qn">{t.n}</b><span>{t.label}</span><span className="muted soon">{t.soon}</span></div>}
          </li>))}
        </ol>)}
    </section>
  );
}

function Setup({ items }: { items: { key: string; label: string }[] }) {
  if (!items.length) return null;
  return (
    <section className="setup" aria-labelledby="set-h">
      <h2 id="set-h">Finish setting up</h2>
      <ul>{items.map((i) => <li key={i.key}>{i.label}</li>)}</ul>
      <p><Link className="btn" to="/setup">Open the setup guide</Link></p>
    </section>
  );
}

/** Top of the owner / registrar / finance dashboards. */
export function StaffBrief({ role }: { role: 'owner' | 'registrar' | 'finance' }) {
  const { data: s, error, loading } = useApi<Summary>('/dashboard/summary');
  if (!s) return error ? <Status kind="error">{error}</Status> : <Loading />;
  const m = s.money, adm = s.admissions, cur = m?.currency ?? 'INR';
  const dueDays = s.year?.term ? Math.max(0, Math.round((Date.parse(s.year.term.endsOn) - Date.parse(s.today)) / 86_400_000)) : null;
  return (
    <div className={loading ? 'dim' : ''}>
      {s.year && (
        <p className="context" aria-label="Academic context">
          {s.year.year ? <><b>{s.year.year.name}</b>{s.year.term ? <> · {s.year.term.name}{dueDays !== null && <> · {dueDays} day{dueDays === 1 ? '' : 's'} left</>}</> : null}</> : 'No active academic year'}
        </p>)}
      <ul className="figs" aria-label="Key figures">
        {m && <Figure label="Collected today" value={money(m.collectedToday, cur)} note={`${money(m.collectedMonth, cur)} this month`} to="/fees" />}
        {m && <Figure label="Overdue" value={money(m.overdueMinor, cur)} note={`${m.overdueCount} invoice${m.overdueCount === 1 ? '' : 's'}`} to="/fees" />}
        {adm && role !== 'finance' && <Figure label="Seats held" value={`${adm.held} of ${adm.seats}`} note={`${adm.byState.waitlisted ?? 0} on waitlist`} />}
        {s.alerts && role !== 'finance' && <Figure label="Messages" value={s.alerts.emailConfigured ? `${s.alerts.pendingMessages} queued` : 'Email off'} note={s.alerts.emailConfigured ? `${s.alerts.failedMessages} failed` : 'Set SMTP_URL to send'} />}
      </ul>
      <Decisions s={s} />
      {s.setup && <Setup items={s.setup} />}
    </div>
  );
}

type Day = { today: string; lessons: { id: string; class: string; classId: string; subject: string | null; room: string | null; startsAt: string; endsAt: string; period: string; changed: boolean; substitute_id: string | null }[];
  unmarked: { id: string; name: string; learners: number; marked: number }[]; marksToEnter: { id: string; name: string; class: string; entered: number; learners: number }[] };

/** Teacher: what to do next, in the order the day happens. */
export function TeacherDay() {
  const { data, error } = useApi<Day>('/dashboard/teacher');
  if (!data) return error ? <Status kind="error">{error}</Status> : <Loading />;
  return (
    <div className="teacher-day">
      {data.lessons.length > 0 && <section aria-labelledby="lessons-h">
        <h2 id="lessons-h">Your lessons today</h2>
        {(
          <ol className="lessons">{data.lessons.map((l) => (
            <li key={l.id}><time>{l.startsAt}<span className="sr"> to {l.endsAt}</span></time>
              <Link to={`/classes/${l.classId}`}><b>{l.class}</b><span className="muted">{[l.subject, l.room].filter(Boolean).join(' · ') || l.period}</span></Link>
              {l.changed && <span className="tag">Cover</span>}</li>))}
          </ol>)}
      </section>}
      {data.marksToEnter.length > 0 && (
        <section aria-labelledby="marks-h">
          <h2 id="marks-h">Marks to enter</h2>
          <ul className="rows">{data.marksToEnter.map((a) => <li key={a.id}><div><b>{a.name}</b> <span className="muted">{a.class} · {a.entered} of {a.learners} entered</span></div></li>)}</ul>
        </section>)}
    </div>
  );
}

type Statement = { children: { learnerId: string; learner: string; currency: string; billedMinor: number; paidMinor: number; refundedMinor: number; pendingMinor: number; dueMinor: number }[] };
/** Guardian: what do I owe, per child, with pending payments kept apart. */
export function FamilyMoney() {
  const { data } = useApi<Statement>('/guardian/statement');
  if (!data?.children.length) return null;
  return (
    <section className="family-money" aria-labelledby="fm-h">
      <h2 id="fm-h">Fees at a glance</h2>
      <ul className="figs">
        {data.children.map((c) => (
          <Figure key={c.learnerId} label={c.learner} value={c.dueMinor ? money(c.dueMinor, c.currency) : 'Nothing due'}
            note={[c.pendingMinor ? `${money(c.pendingMinor, c.currency)} awaiting confirmation` : '', c.refundedMinor ? `${money(c.refundedMinor, c.currency)} refunded` : ''].filter(Boolean).join(' · ') || `${money(c.paidMinor, c.currency)} paid`} to="/fees" />))}
      </ul>
    </section>
  );
}
export { Empty, fmtDay };
