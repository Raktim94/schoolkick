import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { Link } from './router';
import { Empty, fmtTime, Loading, PageHead, Status, useAction, useApi } from './ui';

type Asm = { id: string; name: string; state: 'draft' | 'submitted' | 'approved' | 'released'; maxMarks: number; weight: number; classId: string; subject: string; class: string; entered: number };
type Entry = { learnerId: string; name: string; studentId: string | null; status: string | null; score: number | null };
const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;
const STATE: Record<Asm['state'], string> = { draft: 'Draft: still being entered', submitted: 'Submitted: waiting for approval', approved: 'Approved: ready to release', released: 'Released to families' };
const STATUS_LABEL: Record<string, string> = { scored: 'Scored', absent: 'Absent', exempt: 'Exempt', missing: 'Missing' };

/** Assessments list and creation. Teachers see their classes only (the API enforces it). */
export function Marks({ staff }: { staff: boolean }) {
  const list = useApi<{ assessments: Asm[] }>('/assessments');
  const classes = useApi<{ classes: { id: string; name: string }[] }>('/classes');
  const subjects = useApi<{ subjects: { id: string; name: string }[] }>('/subjects');
  const schemes = useApi<{ schemes: { id: string; name: string; version: number }[] }>('/grading-schemes');
  const act = useAction();
  const create = (e: FormEvent) => {
    e.preventDefault(); const f = e.currentTarget as HTMLFormElement;
    act.run(async () => { await api('POST', '/assessments', { classId: val(e, 'classId'), subjectId: val(e, 'subjectId'), schemeId: val(e, 'schemeId'), name: val(e, 'name'), maxMarks: Number(val(e, 'maxMarks')), weight: Number(val(e, 'weight')) }); f.reset(); list.reload(); return 'Assessment created.'; });
  };
  const addSubject = (e: FormEvent) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', '/subjects', { name: val(e, 'name') }); f.reset(); subjects.reload(); return 'Subject added.'; }); };
  const addScheme = (e: FormEvent) => {
    e.preventDefault(); const f = e.currentTarget as HTMLFormElement;
    act.run(async () => {
      const bands = val(e, 'bands').split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const [grade, min] = s.split(':'); return { grade: grade!.trim(), min: Number(min) }; });
      await api('POST', '/grading-schemes', { name: val(e, 'name'), bands }); f.reset(); schemes.reload(); return 'Grading scheme saved.';
    });
  };
  return (
    <>
      <PageHead title="Marks" sub="Enter marks on any device, submit for approval, then release to families." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <details className="import" open={!list.data?.assessments.length}>
        <summary>New assessment</summary>
        {!subjects.data?.subjects.length || !schemes.data?.schemes.length ? <p className="muted">Add at least one subject and one grading scheme first{staff ? ' (forms below)' : ' (ask an administrator)'}.</p> : null}
        <form className="row" onSubmit={create}>
          <label>Class<select name="classId" required defaultValue=""><option value="" disabled>Choose…</option>{classes.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label>Subject<select name="subjectId" required defaultValue=""><option value="" disabled>Choose…</option>{subjects.data?.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label>Grading<select name="schemeId" required defaultValue=""><option value="" disabled>Choose…</option>{schemes.data?.schemes.map((s) => <option key={s.id} value={s.id}>{s.name} v{s.version}</option>)}</select></label>
          <label>Name<input name="name" required maxLength={120} placeholder="Unit test 1" /></label>
          <label>Out of<input name="maxMarks" type="number" min="1" step="any" required defaultValue={100} /></label>
          <label>Weight %<input name="weight" type="number" min="1" max="100" step="any" required defaultValue={100} /></label>
          <button className="btn" disabled={act.busy}>Create</button>
        </form>
        {staff && <>
          <form className="row" onSubmit={addSubject}><label>New subject<input name="name" required maxLength={80} /></label><button className="btn secondary">Add subject</button></form>
          <form className="row" onSubmit={addScheme}><label>Scheme name<input name="name" required maxLength={80} placeholder="Standard" /></label><label>Bands (grade:minimum %)<input name="bands" required placeholder="A:80, B:60, C:40, D:0" /></label><button className="btn secondary">Save scheme</button></form>
        </>}
      </details>
      {list.loading ? <Loading /> : !list.data?.assessments.length ? <Empty title="No assessments yet" hint="Create one above to start entering marks." /> : (
        <ul className="cards wide">{list.data.assessments.map((a) => (
          <li key={a.id} className="card static"><b>{a.name}</b><span className="muted">{a.class} · {a.subject} · out of {a.maxMarks}</span>
            <span>{STATE[a.state]}. {a.entered} entered.</span><Link className="btn secondary" to={`/marks/${a.id}`}>{a.state === 'draft' ? 'Enter marks' : 'Open'}</Link></li>
        ))}</ul>
      )}
    </>
  );
}

/** Phone-first mark sheet: one large row per learner, status and score together, a single sticky Save. */
export function MarkSheet({ id, staff, canApprove }: { id: string; staff: boolean; canApprove: boolean }) {
  const sheet = useApi<{ assessment: { id: string; name: string; state: Asm['state']; maxMarks: number }; roster: Entry[] }>(`/assessments/${id}/marks`);
  const [draft, setDraft] = useState<Record<string, { status: string; score: string; reason: string }>>({});
  const [csv, setCsv] = useState('');
  const [issues, setIssues] = useState<{ row: number; message: string }[] | null>(null);
  const act = useAction();
  useEffect(() => {
    if (sheet.data) setDraft(Object.fromEntries(sheet.data.roster.map((r) => [r.learnerId, { status: r.status ?? 'scored', score: r.score === null || r.score === undefined ? '' : String(r.score), reason: '' }])));
  }, [sheet.data]);
  if (sheet.loading && !sheet.data) return <Loading />;
  if (!sheet.data) return <Status kind="error">{sheet.error ?? 'Could not load this sheet.'}</Status>;
  const { assessment: a, roster } = sheet.data;
  const editable = a.state === 'draft' || staff;
  const needReason = a.state !== 'draft';
  const dirty = roster.filter((r) => { const d = draft[r.learnerId]; return d && (d.status !== (r.status ?? 'scored') || (d.status === 'scored' && d.score !== (r.score === null || r.score === undefined ? '' : String(r.score)))) && (r.status !== null || d.score !== '' || d.status !== 'scored'); });
  const save = () => act.run(async () => {
    const entries = dirty.map((r) => { const d = draft[r.learnerId]!; return { learnerId: r.learnerId, status: d.status, ...(d.status === 'scored' && { score: Number(d.score) }), ...(needReason && { reason: d.reason }) }; });
    const r = await api<{ saved: number }>('PUT', `/assessments/${id}/marks`, { entries }); sheet.reload(); return `Saved ${r.saved} entr${r.saved === 1 ? 'y' : 'ies'}.`;
  });
  const move = (path: 'submit' | 'approve' | 'release', ok: string) => act.run(async () => { await api('POST', `/assessments/${id}/${path}`); sheet.reload(); return ok; });
  const checkCsv = (dry: boolean) => act.run(async () => {
    const r = await api<{ rows: number; issues: { row: number; message: string }[]; applied: boolean; saved?: number }>('POST', `/assessments/${id}/marks/csv?dryRun=${dry ? 1 : 0}`, csv, 'text/csv');
    setIssues(r.issues); if (r.applied) { setCsv(''); sheet.reload(); return `Imported ${r.saved} rows.`; }
    return r.issues.length ? '' : `Checked ${r.rows} rows. No problems found.`;
  });
  return (
    <>
      <PageHead title={a.name} sub={`Out of ${a.maxMarks}. ${STATE[a.state]}.`}><Link className="btn secondary" to="/marks">All assessments</Link></PageHead>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {!editable && <Status kind="info">This sheet was submitted. A registrar or administrator can correct it.</Status>}
      <ul className="marks-list">
        {roster.map((r) => { const d = draft[r.learnerId] ?? { status: 'scored', score: '', reason: '' }; const over = d.status === 'scored' && d.score !== '' && Number(d.score) > a.maxMarks;
          return (
            <li key={r.learnerId} className="card static">
              <b>{r.name}</b>{r.studentId && <span className="muted"> {r.studentId}</span>}
              <div className="row">
                <label>Status<select disabled={!editable} value={d.status} onChange={(e) => setDraft({ ...draft, [r.learnerId]: { ...d, status: e.target.value } })}>{Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                {d.status === 'scored' && <label>Marks (of {a.maxMarks})<input data-marks inputMode="decimal" type="number" min="0" max={a.maxMarks} step="any" disabled={!editable} value={d.score} aria-invalid={over || undefined} onChange={(e) => setDraft({ ...draft, [r.learnerId]: { ...d, score: e.target.value } })} onKeyDown={(e) => { if (e.key !== 'Enter') return; e.preventDefault(); const all = [...document.querySelectorAll<HTMLInputElement>('input[data-marks]:not(:disabled)')]; all[all.indexOf(e.currentTarget) + 1]?.focus(); }} /></label>}
                {needReason && editable && dirty.includes(r) && <label>Reason for correction<input value={d.reason} minLength={3} maxLength={300} required onChange={(e) => setDraft({ ...draft, [r.learnerId]: { ...d, reason: e.target.value } })} /></label>}
              </div>
              {over && <Status kind="error">More than the maximum of {a.maxMarks}.</Status>}
            </li>); })}
      </ul>
      <div className="sticky-actions row">
        {editable && <button className="btn" disabled={!dirty.length || act.busy} onClick={save}>Save {dirty.length ? `${dirty.length} change${dirty.length === 1 ? '' : 's'}` : ''}</button>}
        {a.state === 'draft' && <button className="btn secondary" disabled={act.busy || dirty.length > 0} onClick={() => move('submit', 'Submitted for approval.')}>Submit for approval</button>}
        {a.state === 'submitted' && canApprove && <button className="btn" disabled={act.busy} onClick={() => move('approve', 'Approved.')}>Approve</button>}
        {a.state === 'approved' && canApprove && <button className="btn" disabled={act.busy} onClick={() => { if (confirm('Release these marks to families? They are notified.')) void move('release', 'Released to families.'); }}>Release to families</button>}
      </div>
      {a.state === 'draft' && <details className="import"><summary>Import from CSV</summary>
        <p className="muted">Columns: <code>student_id</code>, <code>score</code>, optional <code>status</code>. Checked fully before anything is saved.</p>
        <textarea aria-label="CSV contents" rows={4} value={csv} onChange={(e) => { setCsv(e.target.value); setIssues(null); }} placeholder={'student_id,score\nA-1,42'} />
        <div className="row"><button className="btn secondary" disabled={!csv || act.busy} onClick={() => checkCsv(true)}>Check file</button><button className="btn" disabled={!csv || act.busy || issues === null || issues.length > 0} onClick={() => checkCsv(false)}>Import</button></div>
        {issues && issues.length > 0 && <table className="table"><caption>{issues.length} problem(s)</caption><thead><tr><th>Row</th><th>Problem</th></tr></thead><tbody>{issues.map((i, k) => <tr key={k}><td>{i.row}</td><td>{i.message}</td></tr>)}</tbody></table>}
      </details>}
    </>
  );
}

export type Subj = { subject: string; percent: number | null; grade: string | null; result?: 'pass' | 'fail' | null; obtained?: number; outOf?: number; assessments?: { name: string; status: string; score: number | null; max: number; weight?: number }[] };
export type Overall = { percent: number; grade: string; subjects: number; of: number; result?: 'pass' | 'fail' | null } | null;
type Card = { id: string; version: number; learner: string; learnerId: string; yearId: string; termId: string | null; issuedAt: string; withdrawn: boolean; withdrawnReason: string | null; data: { subjects: Subj[]; overall?: Overall; termName?: string | null; yearName?: string; className?: string | null } };
type Year = { id: string; name: string; terms: { id: string; name: string }[] };

/** Every subject on one table: marks, percent, grade and, under each subject, the assessments it came from, then the overall result. */
export function ResultsTable({ subjects, overall, caption }: { subjects: Subj[]; overall?: Overall; caption: string }) {
  return (
    <table className="table results">
      <caption>{caption}</caption>
      <thead><tr><th>Subject</th><th>Marks</th><th>Percent</th><th>Grade</th></tr></thead>
      <tbody>
        {subjects.map((s) => (
          <tr key={s.subject}>
            <td><b>{s.subject}</b>{s.assessments?.length ? <details><summary>{s.assessments.length} assessment{s.assessments.length === 1 ? '' : 's'}</summary>
              <ul className="plain">{s.assessments.map((a, i) => <li key={i}>{a.name}: {a.status === 'scored' ? `${a.score} / ${a.max}` : a.status}{a.weight ? ` (weight ${a.weight})` : ''}</li>)}</ul></details> : null}</td>
            <td>{s.outOf ? `${s.obtained} / ${s.outOf}` : '-'}</td><td>{s.percent === null ? 'no result' : `${s.percent}%`}</td><td><b>{s.grade ?? '-'}</b>{s.result === 'fail' && <span className="muted"> below pass mark</span>}</td>
          </tr>))}
      </tbody>
      {overall && <tfoot><tr><th scope="row" colSpan={2}>Overall <span className="muted">(average of {overall.subjects} subject{overall.subjects === 1 ? '' : 's'}{overall.of > overall.subjects ? `; ${overall.of - overall.subjects} with nothing to count left out` : ''})</span></th><td>{overall.percent}%</td><td><b>{overall.grade}</b>{overall.result && <span> {overall.result === 'pass' ? 'Pass' : 'Did not pass'}</span>}</td></tr></tfoot>}
    </table>
  );
}
const period = (c: Card['data']) => [c.termName ?? 'Whole year', c.yearName].filter(Boolean).join(', ');

/** Report cards: preview from released results, issue one or a whole class, reissue or withdraw with a reason. */
export function ReportCards() {
  const cards = useApi<{ reportCards: Card[] }>('/report-cards');
  const years = useApi<{ years: Year[] }>('/academic/years');
  const learners = useApi<{ learners: { id: string; name: string }[] }>('/learners');
  const classes = useApi<{ classes: { id: string; name: string }[] }>('/classes');
  const [yearId, setYearId] = useState('');
  const [prev, setPrev] = useState<{ learner: { name: string }; subjects: Subj[]; overall: Overall } | null>(null);
  const act = useAction();
  const year = years.data?.years.find((y) => y.id === yearId);
  const g = (f: HTMLFormElement, n: string) => (f.elements.namedItem(n) as HTMLInputElement).value;
  const body = (f: HTMLFormElement) => ({ yearId: g(f, 'yearId'), ...(g(f, 'termId') && { termId: g(f, 'termId') }), ...(g(f, 'passPercent') && { passPercent: Number(g(f, 'passPercent')) }) });
  const one = (f: HTMLFormElement) => ({ learnerId: g(f, 'learnerId'), ...body(f), ...(g(f, 'reason') && { reason: g(f, 'reason') }) });
  const period$ = (
    <><label>Year<select name="yearId" required value={yearId} onChange={(e) => setYearId(e.target.value)}><option value="" disabled>Choose…</option>{years.data?.years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</select></label>
      <label>Term<select name="termId" defaultValue="" key={yearId}><option value="">Whole year</option>{year?.terms.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      <label>Pass mark % (optional)<input name="passPercent" type="number" min="0" max="100" step="any" inputMode="decimal" /></label></>
  );
  return (
    <>
      <PageHead title="Report cards" sub="Built only from marks already released. A new version withdraws the old one, with a reason." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget; act.run(async () => { setPrev(await api('POST', '/report-cards/preview', one(f))); }); }}>
        <label>Learner<select name="learnerId" required defaultValue=""><option value="" disabled>Choose…</option>{learners.data?.learners.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        {period$}
        <label>Reason (only when reissuing)<input name="reason" maxLength={300} /></label>
        <button className="btn secondary" disabled={act.busy}>Preview</button>
        <button type="button" className="btn" disabled={act.busy} onClick={(e) => { const f = (e.currentTarget as HTMLButtonElement).form!; if (!f.reportValidity()) return; act.run(async () => { await api('POST', '/report-cards/issue', one(f)); cards.reload(); return 'Report card issued.'; }); }}>Issue</button>
      </form>
      {prev && (prev.subjects.length ? <ResultsTable caption={`Preview for ${prev.learner.name}`} subjects={prev.subjects} overall={prev.overall} /> : <Status kind="info">No released results yet for {prev.learner.name} in this period.</Status>)}
      <details className="import"><summary>Issue for a whole class</summary>
        <p className="muted">Gives every learner in the class who has released results a first report card. Cards that already exist are left as they are.</p>
        <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget; act.run(async () => {
          const r = await api<{ issued: number; alreadyIssued: number; noResults: string[] }>('POST', '/report-cards/issue-class', { classId: g(f, 'classId'), ...body(f) });
          cards.reload(); return `${r.issued} issued, ${r.alreadyIssued} already had one${r.noResults.length ? `, no released results yet for ${r.noResults.join(', ')}` : ''}.`; }); }}>
          <label>Class<select name="classId" required defaultValue=""><option value="" disabled>Choose…</option>{classes.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          {period$}
          <button className="btn" disabled={act.busy}>Issue for the class</button></form></details>
      {cards.loading ? <Loading /> : !cards.data?.reportCards.length ? <Empty title="No report cards issued" /> : (
        <ul className="cards wide">{cards.data.reportCards.map((c) => (
          <li key={c.id} className="card static"><b>{c.learner}</b> <span className="muted">{period(c.data)}, version {c.version}{c.withdrawn ? `, withdrawn: ${c.withdrawnReason}` : ''}</span>
            <span>{c.data.subjects.map((s) => `${s.subject} ${s.grade ?? 'n/a'}`).join(' · ')}</span>
            {c.data.overall && <span><b>Overall {c.data.overall.percent}%, grade {c.data.overall.grade}{c.data.overall.result ? `, ${c.data.overall.result === 'pass' ? 'pass' : 'did not pass'}` : ''}</b></span>}
            <a className="btn secondary" href={`/api/v1/report-cards/${c.id}/pdf`} target="_blank" rel="noreferrer">Report card PDF</a>
            {!c.withdrawn && <button className="btn secondary" disabled={act.busy} onClick={() => { const reason = prompt('Why is this card being withdrawn?'); if (reason && reason.length >= 3) act.run(async () => { await api('POST', `/report-cards/${c.id}/withdraw`, { reason }); cards.reload(); return 'Withdrawn.'; }); }}>Withdraw</button>}</li>
        ))}</ul>
      )}
    </>
  );
}

/** Family view: every issued report card for each linked child, all subjects at once, with a printable PDF. */
export function FamilyResults() {
  const cards = useApi<{ reportCards: Card[] }>('/report-cards');
  if (cards.loading && !cards.data) return <Loading />;
  const list = cards.data?.reportCards ?? [];
  return (
    <>
      <PageHead title="Report cards" />
      {!list.length ? <Empty title="No results released yet" hint="When the school issues a report card it appears here, with every subject." /> : list.map((c) => (
        <section key={c.id} className="panel">
          <h2>{c.learner}</h2>
          <ResultsTable caption={`${period(c.data)}${c.data.className ? `, ${c.data.className}` : ''}. Issued ${fmtTime(c.issuedAt)}.`} subjects={c.data.subjects} overall={c.data.overall} />
          <a className="btn secondary" href={`/api/v1/report-cards/${c.id}/pdf`} target="_blank" rel="noreferrer">Print or save as PDF</a>
        </section>))}
    </>
  );
}
