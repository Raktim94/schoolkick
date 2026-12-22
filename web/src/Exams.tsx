import { useState } from 'react';
import { t, localeTag } from './i18n';
import type { FormEvent } from 'react';
import { api } from './api';
import { Link } from './router';
import { money } from './money';
import { Empty, Loading, PageHead, Status, useAction, useApi } from './ui';

const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;
const day = (iso: string | null) => (iso ? new Date(iso + 'T00:00:00').toLocaleDateString(localeTag(), { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const minor = (t: string, cur: string) => Math.round(Number(t || 0) * 10 ** (new Intl.NumberFormat('en', { style: 'currency', currency: cur }).resolvedOptions().maximumFractionDigits ?? 2));

const STATE: Record<string, [string, string, string]> = {
  awaiting_payment: ['Fee not paid yet', '•', 'info'], payment_pending: ['Payment being confirmed', '…', 'info'], in_review: ['Paid, waiting for the school to review', '…', 'info'],
  approved: ['Approved', '✓', 'ok'], rejected: ['Not accepted', '×', 'bad'],
};
const Pill = ({ k }: { k: string }) => { const [w, g, t] = STATE[k] ?? [k, '•', 'info']; return <span className={`pill ${t}`}><i aria-hidden="true">{g}</i>{w}</span>; };

/* ================= Parent ================= */
type Item = { learnerId: string; learner: string; canRegister: boolean; blockedReason: string | null;
  exam: { id: string; name: string; currency: string; subjects: string[]; examDate: string | null; opensOn: string; closesOn: string; lateClosesOn: string | null; window: string; feeBaseMinor: number; feePerSubjectMinor: number; lateFeeMinor: number };
  registration: { id: string; subjects: string[]; late: boolean; invoice: string; amountMinor: number; status: string; hallTicket: string | null; decisionNote: string | null } | null };

export function GuardianExams() {
  const { data, loading, error, reload } = useApi<{ items: Item[] }>('/guardian/exams');
  if (loading && !data) return <Loading />;
  if (error && !data) return <Status kind="error">{error}</Status>;
  return (
    <>
      <PageHead title="Exams" sub="Register, pay the exam fee and get the hall ticket here." />
      {!data?.items.length ? <Empty title={t('No open exams')} hint={t('When the school opens exam registration, it appears here for each child.')} /> : (
        <ul className="cards wide">{data.items.map((i) => <ExamCard key={i.learnerId + i.exam.id} i={i} onDone={reload} />)}</ul>
      )}
    </>
  );
}

function ExamCard({ i, onDone }: { i: Item; onDone: () => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const act = useAction();
  const late = i.exam.window === 'late';
  const total = i.exam.feeBaseMinor + i.exam.feePerSubjectMinor * picked.length + (late ? i.exam.lateFeeMinor : 0);
  const submit = (e: FormEvent) => { e.preventDefault(); act.run(async () => { await api('POST', `/guardian/exams/${i.exam.id}/register`, { learnerId: i.learnerId, subjects: picked, accommodations: val(e, 'acc') || undefined }); onDone(); return t('Registered. Pay the exam fee under Fees to continue.'); }); };
  return (
    <li className="card static">
      <div className="split"><b>{i.exam.name}</b>{i.registration && <Pill k={i.registration.status} />}</div>
      <p className="muted small-print">{i.learner}{i.exam.examDate ? t(' · exam on {date}', { date: day(i.exam.examDate) }) : ''}{' '}{t('· register by {date}', { date: day(i.exam.closesOn) })}{i.exam.lateClosesOn ? t(' (late until {date}, extra {amount})', { date: day(i.exam.lateClosesOn), amount: money(i.exam.lateFeeMinor, i.exam.currency) }) : ''}</p>
      {i.registration ? (
        <>
          <p>{t('Subjects:')}{' '}{i.registration.subjects.join(', ')}{t('. Fee {amount} ({invoice})', { amount: money(i.registration.amountMinor, i.exam.currency), invoice: i.registration.invoice })}{i.registration.late ? t(', late') : ''}.</p>
          {['awaiting_payment', 'payment_pending'].includes(i.registration.status) && <Link className="btn" to="/fees">{t('Go to Fees to pay')}</Link>}
          {i.registration.status === 'approved' && <Link className="btn" to={`/hall-ticket/${i.registration.id}`}>{t('Open hall ticket {hallTicket}', { hallTicket: i.registration.hallTicket })}</Link>}
          {i.registration.status === 'rejected' && <p>{t('The school did not accept this registration: {decisionNote}', { decisionNote: i.registration.decisionNote })}</p>}
        </>
      ) : i.canRegister ? (
        <form className="stack" onSubmit={submit}>
          <fieldset className="subjects"><legend>{t('Subjects')}</legend>
            {i.exam.subjects.map((s) => <label key={s} className="check"><input type="checkbox" checked={picked.includes(s)} onChange={(e) => setPicked(e.target.checked ? [...picked, s] : picked.filter((x) => x !== s))} />{s}</label>)}
          </fieldset>
          <label>{t('Accommodations needed (optional)')}<input name="acc" maxLength={500} /></label>
          <p className="amount" aria-live="polite">{picked.length ? money(total, i.exam.currency) : t('Choose subjects to see the fee')}</p>
          <button className="btn" disabled={act.busy || !picked.length}>{t('Register and create the fee')}</button>
          {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
        </form>
      ) : <Status kind="info">{i.blockedReason}</Status>}
    </li>
  );
}

export function HallTicket({ id }: { id: string }) {
  const { data, error } = useApi<{ subjects: string[]; learner: string; studentId: string | null; exam: string; examDate: string | null; institution: string; hallTicket: string; seats: { paper: string; day: string; startsAt: string; endsAt: string; room: string | null; seatNo: number }[] }>(`/guardian/exams/registrations/${id}/hall-ticket`);
  if (error && !data) return <Status kind="error">{error}</Status>;
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title={t('Hall ticket {hallTicket}', { hallTicket: data.hallTicket })}><button className="btn secondary" onClick={() => window.print()}>{t('Print')}</button></PageHead>
      <article className="paper"><header><h2>{data.institution}</h2><p className="muted">{t('Hall ticket · {exam}', { exam: data.exam })}</p></header>
        <dl className="facts">
          <div><dt>{t('Candidate')}</dt><dd>{data.learner}</dd></div>
          {data.studentId && <div><dt>{t('Student ID')}</dt><dd>{data.studentId}</dd></div>}
          <div><dt>{t('Hall ticket number')}</dt><dd>{data.hallTicket}</dd></div>
          {data.examDate && <div><dt>{t('Exam date')}</dt><dd>{day(data.examDate)}</dd></div>}
          <div><dt>{t('Subjects')}</dt><dd>{data.subjects.join(', ')}</dd></div>
        </dl>
        {data.seats.length > 0 && (<><h3>{t('Seat for each paper')}</h3>
          <table className="table"><thead><tr><th>{t('Paper')}</th><th>{t('Date')}</th><th>{t('Time')}</th><th>{t('Room')}</th><th>{t('Seat')}</th></tr></thead>
            <tbody>{data.seats.map((q, i) => <tr key={i}><td>{q.paper}</td><td>{day(q.day)}</td><td>{t('{startsAt} to {endsAt}', { startsAt: q.startsAt, endsAt: q.endsAt })}</td><td>{q.room ?? '—'}</td><td>{q.seatNo}</td></tr>)}</tbody></table></>)}
        <p className="muted small-print">{t('Bring this ticket and a school ID. The school may ask for identity proof.')}</p>
      </article>
    </>
  );
}

/* ================= Staff ================= */
type Ex = { id: string; name: string; currency: string; subjects: string[]; window: string; opensOn: string; closesOn: string; lateClosesOn: string | null; examDate: string | null; minAttendancePct: number | null; registered: number };
type Reg = { id: string; learner: string; studentId: string | null; subjects: string[]; accommodations: string | null; late: boolean; overrideReason: string | null; invoice: string; status: string; hallTicket: string | null };

export function StaffExams({ currency }: { currency: string }) {
  const { data, loading, error, reload } = useApi<{ exams: Ex[] }>('/exams');
  const act = useAction();
  const create = (e: FormEvent) => {
    e.preventDefault();
    const f = e.currentTarget as HTMLFormElement;
    act.run(async () => {
      await api('POST', '/exams', { name: val(e, 'name'), subjects: val(e, 'subjects').split(',').map((x) => x.trim()).filter(Boolean), feeBaseMinor: minor(val(e, 'base'), currency), feePerSubjectMinor: minor(val(e, 'per'), currency), lateFeeMinor: minor(val(e, 'late'), currency),
        opensOn: val(e, 'opens'), closesOn: val(e, 'closes'), lateClosesOn: val(e, 'lateCloses') || undefined, examDate: val(e, 'date') || undefined, minAttendancePct: val(e, 'att') ? Number(val(e, 'att')) : undefined });
      f.reset(); reload(); return t('Exam created.');
    });
  };
  return (
    <>
      <PageHead title="Exams" sub="Open registration, set the fee and rule, then review paid registrations." />
      <details className="import" open={!data?.exams.length}>
        <summary>{t('Create an exam')}</summary>
        <form className="grid-form" onSubmit={create}>
          <label>{t('Name')}<input name="name" required minLength={2} maxLength={120} /></label>
          <label>{t('Subjects (comma separated)')}<input name="subjects" required placeholder={t('Maths, Science, English')} /></label>
          <label>{t('Base fee ({currency})', { currency })}<input name="base" type="number" min="0" step="0.01" defaultValue="0" /></label>
          <label>{t('Fee per subject')}<input name="per" type="number" min="0" step="0.01" defaultValue="0" /></label>
          <label>{t('Late fee (optional)')}<input name="late" type="number" min="0" step="0.01" defaultValue="0" /></label>
          <label>{t('Registration opens')}<input name="opens" type="date" required /></label>
          <label>{t('Closes')}<input name="closes" type="date" required /></label>
          <label>{t('Late window ends (optional)')}<input name="lateCloses" type="date" /></label>
          <label>{t('Exam date (optional)')}<input name="date" type="date" /></label>
          <label>{t('Minimum attendance % (optional)')}<input name="att" type="number" min="1" max="100" /></label>
          <button className="btn" disabled={act.busy}>{t('Create exam')}</button>
        </form>
      </details>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {loading && !data ? <Loading /> : error && !data ? <Status kind="error">{error}</Status> : !data?.exams.length ? <Empty title={t('No exams yet')} hint={t('Create the first exam above.')} /> : (
        <ul className="cards wide">{data.exams.map((x) => <ExamAdmin key={x.id} x={x} />)}</ul>
      )}
    </>
  );
}

function ExamAdmin({ x }: { x: Ex }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="card static">
      <div className="split"><b>{x.name}</b><span className="pill info">{x.window === 'open' ? t('Open') : x.window === 'late' ? t('Late window') : x.window === 'early' ? t('Not open yet') : t('Closed')}</span></div>
      <p className="muted small-print">{t('{date} to {date2}', { date: day(x.opensOn), date2: day(x.closesOn) })}{x.lateClosesOn ? t(' (late to {date})', { date: day(x.lateClosesOn) }) : ''}{' '}{t('· {registered} registered', { registered: x.registered })}{x.minAttendancePct ? t(' · needs {minAttendancePct}% attendance', { minAttendancePct: x.minAttendancePct }) : ''}</p>
      <button className="btn secondary" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('Hide') : t('Show')}{' '}{t('registrations')}</button>
      {open && <Registrations examId={x.id} />}
    </li>
  );
}

function Registrations({ examId }: { examId: string }) {
  const { data, loading, reload } = useApi<{ registrations: Reg[] }>(`/exams/${examId}/registrations`);
  const act = useAction();
  if (loading && !data) return <Loading />;
  const decide = (e: FormEvent, id: string, d: string) => { e.preventDefault(); act.run(async () => { const r = await api<{ hallTicket: string | null }>('POST', `/exams/registrations/${id}/decide`, { decision: d, note: val(e, 'note') }); reload(); return d === 'approved' ? t('Approved. Hall ticket {hallTicket}.', { hallTicket: r.hallTicket }) : t('Rejected.'); }); };
  if (!data?.registrations.length) return <p className="muted">{t('No registrations yet.')}</p>;
  return (
    <div className="stack">
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <ul className="plain-rows">{data.registrations.map((r) => (
        <li key={r.id}>
          <span><b>{r.learner}</b> {r.studentId && <span className="muted">({r.studentId})</span>} · {r.subjects.join(', ')} · {r.invoice}{r.late ? t(' · late') : ''}{r.accommodations ? t(' · needs: {accommodations}', { accommodations: r.accommodations }) : ''}{r.overrideReason ? t(' · eligibility overridden: {overrideReason}', { overrideReason: r.overrideReason }) : ''}</span>
          <Pill k={r.status} />
          {r.status === 'in_review' && (
            <form className="grid-form" onSubmit={(e) => decide(e, r.id, (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') ?? 'rejected')}>
              <label>{t('Note')}<input name="note" required minLength={3} maxLength={300} /></label>
              <div className="row tight"><button className="btn" value="approved" disabled={act.busy}>{t('Approve and issue hall ticket')}</button><button className="btn secondary" value="rejected" disabled={act.busy}>{t('Reject')}</button></div>
            </form>
          )}
          {r.hallTicket && <span className="small-print">{t('Hall ticket {hallTicket}', { hallTicket: r.hallTicket })}</span>}
        </li>
      ))}</ul>
    </div>
  );
}
