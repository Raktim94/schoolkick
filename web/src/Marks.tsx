import { EditBox, LearnerSelect } from './Corrections';
import { confirmDialog, promptDialog } from './dialogs';
import { FamilyProgressCards } from './ProgressCard';
import { Fragment, useEffect, useRef, useState } from 'react';
import type { ClipboardEvent, FormEvent, KeyboardEvent } from 'react';
import { api } from './api';
import { Link } from './router';
import { t } from './i18n';
import { cellText, parseCell, planPaste } from './marksGrid';
import type { Parsed } from './marksGrid';
import { useOnline } from './offline';
import { Empty, fmtTime, Loading, Meter, PageHead, Status, useAction, useApi } from './ui';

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
    act.run(async () => { await api('POST', '/assessments', { classId: val(e, 'classId'), subjectId: val(e, 'subjectId'), schemeId: val(e, 'schemeId'), name: val(e, 'name'), maxMarks: Number(val(e, 'maxMarks')), weight: Number(val(e, 'weight')) }); f.reset(); list.reload(); return t('Assessment created.'); });
  };
  const addSubject = (e: FormEvent) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', '/subjects', { name: val(e, 'name') }); f.reset(); subjects.reload(); return t('Subject added.'); }); };
  const addScheme = (e: FormEvent) => {
    e.preventDefault(); const f = e.currentTarget as HTMLFormElement;
    act.run(async () => {
      const bands = val(e, 'bands').split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const [grade, min] = s.split(':'); return { grade: grade!.trim(), min: Number(min) }; });
      await api('POST', '/grading-schemes', { name: val(e, 'name'), bands }); f.reset(); schemes.reload(); return t('Grading scheme saved.');
    });
  };
  return (
    <>
      <PageHead title="Marks" sub="Enter marks on any device, submit for approval, then release to families." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <details className="import" open={!list.data?.assessments.length}>
        <summary>{t('New assessment')}</summary>
        {!subjects.data?.subjects.length || !schemes.data?.schemes.length ? <p className="muted">{t('Add at least one subject and one grading scheme first')}{staff ? t(' (forms below)') : t(' (ask an administrator)')}.</p> : null}
        <form className="row" onSubmit={create}>
          <label>{t('Class')}<select name="classId" required defaultValue=""><option value="" disabled>{t('Choose…')}</option>{classes.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label>{t('Subject')}<select name="subjectId" required defaultValue=""><option value="" disabled>{t('Choose…')}</option>{subjects.data?.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label>{t('Grading')}<select name="schemeId" required defaultValue=""><option value="" disabled>{t('Choose…')}</option>{schemes.data?.schemes.map((s) => <option key={s.id} value={s.id}>{s.name} v{s.version}</option>)}</select></label>
          <label>{t('Name')}<input name="name" required maxLength={120} placeholder={t('Unit test 1')} /></label>
          <label>{t('Out of')}<input name="maxMarks" type="number" min="1" step="any" required defaultValue={100} /></label>
          <label>{t('Weight %')}<input name="weight" type="number" min="1" max="100" step="any" required defaultValue={100} /></label>
          <button className="btn" disabled={act.busy}>{t('Create')}</button>
        </form>
        {staff && <>
          <form className="row" onSubmit={addSubject}><label>{t('New subject')}<input name="name" required maxLength={80} /></label><button className="btn secondary">{t('Add subject')}</button></form>
          <form className="row" onSubmit={addScheme}><label>{t('Scheme name')}<input name="name" required maxLength={80} placeholder={t('Standard')} /></label><label>{t('Bands (grade:minimum %)')}<input name="bands" required placeholder="A:80, B:60, C:40, D:0" /></label><button className="btn secondary">{t('Save scheme')}</button></form>
        </>}
      </details>
      {list.loading ? <Loading /> : !list.data?.assessments.length ? <Empty title={t('No assessments yet')} hint={t('Create one above to start entering marks.')} /> : (
        <ul className="cards wide">{list.data.assessments.map((a) => (
          <li key={a.id} className="card static"><b>{a.name}</b><span className="muted">{t('{class} · {subject} · out of {maxMarks}', { class: a.class, subject: a.subject, maxMarks: a.maxMarks })}</span>
            <span>{t(STATE[a.state])}{t('. {entered} entered.', { entered: a.entered })}</span><Link className="btn secondary" to={`/marks/${a.id}`}>{a.state === 'draft' ? t('Enter marks') : t('Open')}</Link>
            {a.state === 'draft' && <EditBox title={a.name} path={`/assessments/${a.id}/rename`} done={list.reload} remove={a.entered ? undefined : { path: `/assessments/${a.id}/delete`, ask: 'Delete this assessment? No marks have been entered.' }} fields={[{ name: 'name', label: 'Name', value: a.name, required: true, max: 120 }]} />}</li>
        ))}</ul>
      )}
    </>
  );
}

/** The sheet's whole working history, loaded only when opened: every entry, who made it, when and why. */
function MarkHistory({ id }: { id: string }) {
  const { data, error } = useApi<{ entries: { id: number; learner: string; status: string; score: number | null; reason: string | null; by: string; at: string }[] }>(`/assessments/${id}/marks/history`);
  if (error && !data) return <Status kind="error">{error}</Status>;
  if (!data) return <Loading />;
  if (!data.entries.length) return <p className="muted">{t('Nothing has been entered yet.')}</p>;
  return (
    <table className="table"><thead><tr><th scope="col">{t('When')}</th><th scope="col">{t('Learner')}</th><th scope="col">{t('Entry')}</th><th scope="col">{t('By')}</th><th scope="col">{t('Reason')}</th></tr></thead>
      <tbody>{data.entries.map((e) => <tr key={e.id}><td>{fmtTime(e.at)}</td><td>{e.learner}</td><td>{e.status === 'scored' ? e.score : t(STATUS_LABEL[e.status] ?? e.status)}</td><td>{e.by}</td><td>{e.reason ?? '—'}</td></tr>)}</tbody></table>
  );
}

const draftKey = (id: string) => `schoolkick:marks:${id}`;
const readDraft = (id: string): Record<string, string> => { try { return JSON.parse(localStorage.getItem(draftKey(id)) ?? '{}'); } catch { return {}; } };
const writeDraft = (id: string, v: Record<string, string>) => { try { Object.keys(v).length ? localStorage.setItem(draftKey(id), JSON.stringify(v)) : localStorage.removeItem(draftKey(id)); } catch { /* storage unavailable */ } };

/**
 * The mark sheet as a keyboard grid. One field per learner: type a mark, or A, E or M. Enter or the down arrow moves to the next learner,
 * the up arrow to the previous one, and a column pasted from a spreadsheet fills down from the focused row. On a draft sheet every change
 * saves by itself (and is kept on this device meanwhile); after submission a correction needs a reason and is saved with one tap.
 * Nothing is ever overwritten: every entry stays in the history below the sheet.
 */
export function MarkSheet({ id, staff, canApprove }: { id: string; staff: boolean; canApprove: boolean }) {
  const sheet = useApi<{ assessment: { id: string; name: string; state: Asm['state']; maxMarks: number }; roster: Entry[] }>(`/assessments/${id}/marks`);
  const [cells, setCells] = useState<Record<string, string>>(() => readDraft(id));   // only what the teacher typed
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<'idle' | 'saving' | 'error'>('idle');
  const [note, setNote] = useState(''), [clash, setClash] = useState('');
  const [showHistory, setShowHistory] = useState(false), [saves, setSaves] = useState(0);
  const [csv, setCsv] = useState('');
  const [issues, setIssues] = useState<{ row: number; message: string }[] | null>(null);
  const act = useAction();
  const online = useOnline();
  const grid = useRef<HTMLTableSectionElement>(null);
  const busy = useRef(false), again = useRef(false), focused = useRef(false);
  const a = sheet.data?.assessment, roster = sheet.data?.roster ?? [];
  const max = a?.maxMarks ?? 100, draft = a?.state === 'draft', editable = !!a && (draft || staff), needReason = !draft;

  // What the server has accepted but the reloaded sheet does not show yet. Without it the fields would blank between a save and the reload.
  const [saved, setSaved] = useState<Record<string, { status: string; score: number | null }>>({});
  useEffect(() => { setSaved({}); }, [sheet.data]);

  const rows = roster.map((row) => {
    const r = saved[row.learnerId] ? { ...row, ...saved[row.learnerId] } : row;
    const server = cellText(r.status, r.score), text = cells[r.learnerId] ?? server, parsed = parseCell(text, max), had = r.status !== null;
    const same = parsed.kind === 'ok' && parsed.status === (r.status ?? '') && (parsed.score ?? null) === (r.score ?? null);
    const dirty = parsed.kind === 'ok' && !same;
    const problem = parsed.kind === 'error' ? parsed.why : parsed.kind === 'empty' && had && text !== server ? 'cleared' : null;
    return { r, text, parsed, dirty, problem };
  });
  const entered = rows.filter((x) => x.parsed.kind === 'ok').length, dirty = rows.filter((x) => x.dirty), bad = rows.filter((x) => x.problem);
  const dirtyKey = dirty.map((x) => `${x.r.learnerId}=${x.text}`).join('|');
  const set = (learnerId: string, text: string) => setCells((c) => ({ ...c, [learnerId]: text }));

  // Keep unsaved typing on this device, so a refresh or a dropped connection loses nothing.
  useEffect(() => { writeDraft(id, Object.fromEntries(Object.entries(cells).filter(([k, v]) => { const r = roster.find((x) => x.learnerId === k); return !r || v !== cellText(r.status, r.score); }))); }, [id, cells, roster]);

  const send = async () => {
    if (busy.current) { again.current = true; return; }
    const todo = dirty.map((x) => ({ id: x.r.learnerId, text: x.text, parsed: x.parsed as Extract<Parsed, { kind: 'ok' }>, reason: reasons[x.r.learnerId]?.trim() ?? '', was: x.r.status === null ? null : { status: x.r.status, score: x.r.score }, name: x.r.name }));
    if (!todo.length) return;
    busy.current = true; setSaving('saving');
    try {
      await api('PUT', `/assessments/${id}/marks`, { entries: todo.map((t) => ({ learnerId: t.id, status: t.parsed.status, was: t.was, ...(t.parsed.status === 'scored' && { score: t.parsed.score }), ...(needReason && { reason: t.reason }) })) });
      setSaved((s) => ({ ...s, ...Object.fromEntries(todo.map((t) => [t.id, { status: t.parsed.status, score: t.parsed.score }])) }));
      // Forget only what was sent and has not been changed since; anything typed meanwhile is still waiting.
      setCells((c) => { const n = { ...c }; for (const t of todo) if (n[t.id] === t.text) delete n[t.id]; return n; });
      if (needReason) setReasons((rs) => { const n = { ...rs }; for (const t of todo) delete n[t.id]; return n; });
      setSaving('idle'); setSaves((n) => n + 1); sheet.reload();
    } catch (e: any) {
      const lost = e.code === 'stale' && todo.find((x) => x.id === e.details?.learnerId);
      if (lost) {
        // Show the other person's mark in that cell; the rest of the typing stays and is sent again.
        setCells((c) => { const n = { ...c }; delete n[lost.id]; return n; });
        setSaved((s) => { const n = { ...s }; delete n[lost.id]; return n; });
        setClash(t('Someone else changed the mark for {name}. Their mark is shown; you had typed {value}.', { name: lost.name, value: lost.text }));
        setSaving('idle'); sheet.reload();
      } else { setSaving('error'); setNote(e.message ?? ''); }
    }
    finally { busy.current = false; if (again.current) { again.current = false; void send(); } }
  };
  // Draft sheets save by themselves a moment after the last change.
  useEffect(() => {
    if (!editable || !draft || !dirty.length) return;
    if (!online) return;
    const t = setTimeout(() => { void send(); }, 900);
    return () => clearTimeout(t);
  }, [dirtyKey, editable, draft, online]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (online && saving === 'error' && draft) void send(); }, [online]); // eslint-disable-line react-hooks/exhaustive-deps

  // Start on the first empty field, so a teacher can begin typing straight away.
  useEffect(() => {
    if (!sheet.data || focused.current || !editable || !draft) return;
    focused.current = true;
    const el = [...(grid.current?.querySelectorAll<HTMLInputElement>('input[data-marks]') ?? [])].find((i) => !i.value);
    el?.focus();
  }, [sheet.data, editable, draft]);

  if (sheet.loading && !sheet.data) return <Loading />;
  if (!sheet.data || !a) return <Status kind="error">{sheet.error ?? t('Could not load this sheet.')}</Status>;

  const inputs = () => [...(grid.current?.querySelectorAll<HTMLInputElement>('input[data-marks]') ?? [])];
  const goto = (from: number, step: number) => { const list = inputs(); const el = list[from + step]; if (el) { el.focus(); el.select(); } else if (step > 0) (document.querySelector('.sticky-actions button:not([disabled])') as HTMLElement | null)?.focus(); };
  const onKey = (i: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); goto(i, e.shiftKey ? -1 : 1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); goto(i, 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); goto(i, -1); }
  };
  const onPaste = (i: number) => (e: ClipboardEvent<HTMLInputElement>) => {
    const plan = planPaste(e.clipboardData.getData('text'), roster.map((r) => ({ id: r.learnerId, name: r.name, studentId: r.studentId })), i);
    if (plan.single || !plan.assignments.length) return;        // one value: let the browser paste it
    e.preventDefault();
    setCells((c) => { const n = { ...c }; for (const x of plan.assignments) n[x.id] = x.text; return n; });
    const first = roster.find((r) => r.learnerId === plan.assignments[0]!.id)?.name ?? '';
    setNote(plan.ignored ? t('Pasted {n} marks starting at {name}. {m} values did not fit or match a learner and were left out.', { n: plan.assignments.length, name: first, m: plan.ignored }) : t('Pasted {n} marks starting at {name}.', { n: plan.assignments.length, name: first }));
  };
  const move = (path: 'submit' | 'approve' | 'release', ok: string) => act.run(async () => { await api('POST', `/assessments/${id}/${path}`); sheet.reload(); return ok; });
  const reasonsDone = dirty.every((x) => (reasons[x.r.learnerId]?.trim().length ?? 0) >= 3);
  const checkCsv = (dry: boolean) => act.run(async () => {
    const r = await api<{ rows: number; issues: { row: number; message: string }[]; applied: boolean; saved?: number }>('POST', `/assessments/${id}/marks/csv?dryRun=${dry ? 1 : 0}`, csv, 'text/csv');
    setIssues(r.issues); if (r.applied) { setCsv(''); sheet.reload(); return t('Imported {saved} rows.', { saved: r.saved }); }
    return r.issues.length ? '' : t('Checked {rows} rows. No problems found.', { rows: r.rows });
  });
  const missing = rows.length - entered;
  const status = !online ? t('Offline. Your changes are kept on this device.') : saving === 'saving' ? t('Saving…') : saving === 'error' ? t('Not saved.') : dirty.length || bad.length ? (draft ? t('Saving soon…') : t('Not saved yet.')) : t('All changes saved.');
  return (
    <>
      <PageHead title={a.name} sub={`${t('Out of {max}.', { max: a.maxMarks })} ${t(STATE[a.state])}.`}><Link className="btn secondary" to="/marks">{t('All assessments')}</Link></PageHead>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {clash && <Status kind="error">{clash}</Status>}
      {!editable && <Status kind="info">{t('This sheet was submitted. A registrar or administrator can correct it.')}</Status>}
      <div className="marks-progress" role="status" aria-live="polite">
        <Meter value={entered} max={rows.length} label={t('Marks entered')} />
        <b>{t('{n} of {total} entered', { n: entered, total: rows.length })}</b><span className="muted"> · {status}</span>
        {saving === 'error' && <button type="button" className="btn small secondary" onClick={() => void send()}>{t('Retry')}</button>}
      </div>
      {editable && <p className="muted marks-help">{t('Type a mark, or A for absent, E for exempt, M for missing. Press Enter for the next learner. You can paste a column from a spreadsheet.')}</p>}
      <p className="sr" role="status" aria-live="polite">{note}</p>
      <table className="table marks-grid">
        <caption className="sr">{a.name}</caption>
        <thead><tr><th scope="col">{t('Learner')}</th><th scope="col">{t('Marks (of {max})', { max: a.maxMarks })}</th><th scope="col" className="state">{t('Entry')}</th></tr></thead>
        <tbody ref={grid}>
          {rows.map((x, i) => {
            const err = x.problem === 'over' ? t('More than the maximum of {max}.', { max: a.maxMarks }) : x.problem === 'bad' ? t('Enter a number from 0 to {max}, or A, E or M.', { max: a.maxMarks }) : x.problem === 'cleared' ? t('Type a mark, or M if it is missing.') : '';
            const label = x.parsed.kind === 'ok' ? t(STATUS_LABEL[x.parsed.status] ?? '') : t('Not entered');
            const ask = needReason && editable && x.dirty;
            return (
              <Fragment key={x.r.learnerId}>
                <tr className={x.problem ? 'bad' : x.dirty ? 'changed' : undefined}>
                  <th scope="row">{x.r.name}{x.r.studentId && <span className="muted"> {x.r.studentId}</span>}</th>
                  <td>
                    <input data-marks inputMode="decimal" autoComplete="off" enterKeyHint="next" maxLength={7} value={x.text} disabled={!editable}
                      aria-label={t('Marks for {name}', { name: x.r.name })} aria-invalid={x.problem ? true : undefined} aria-describedby={err ? `me-${x.r.learnerId}` : undefined}
                      onChange={(e) => set(x.r.learnerId, e.target.value)} onKeyDown={onKey(i)} onPaste={onPaste(i)} onFocus={(e) => e.target.select()} />
                    {err && <p className="field-error" id={`me-${x.r.learnerId}`}>{err}</p>}
                  </td>
                  <td className="state">{label}</td>
                </tr>
                {ask && <tr className="reason-row"><td colSpan={3}><label>{t('Reason for correction')}<input value={reasons[x.r.learnerId] ?? ''} minLength={3} maxLength={300} aria-label={t('Reason for correction')}
                  onChange={(e) => setReasons((rs) => ({ ...rs, [x.r.learnerId]: e.target.value }))} onKeyDown={(e) => { if (e.key === 'Enter' && reasonsDone && !bad.length) { e.preventDefault(); void send(); } }} /></label></td></tr>}
              </Fragment>);
          })}
        </tbody>
      </table>
      <div className="sticky-actions row">
        {editable && needReason && <button className="btn" disabled={!dirty.length || !reasonsDone || bad.length > 0 || saving === 'saving'} onClick={() => void send()}>{dirty.length ? t('Save {n} corrections', { n: dirty.length }) : t('No changes to save')}</button>}
        {draft && <button className="btn" disabled={act.busy || dirty.length > 0 || bad.length > 0 || missing > 0 || saving !== 'idle'} onClick={() => move('submit', 'Submitted for approval.')}>{t('Submit for approval')}</button>}
        {draft && missing > 0 && <span className="muted">{t('{n} learners still have no mark.', { n: missing })}</span>}
        {a.state === 'submitted' && canApprove && <button className="btn" disabled={act.busy} onClick={() => move('approve', 'Approved.')}>{t('Approve')}</button>}
        {a.state === 'approved' && canApprove && <button className="btn" disabled={act.busy} onClick={async () => { if (await confirmDialog('Release these marks to families? They are notified.', 'Release to families')) void move('release', 'Released to families.'); }}>{t('Release to families')}</button>}
      </div>
      <details className="import" onToggle={(e) => setShowHistory((e.currentTarget as HTMLDetailsElement).open)}><summary>{t('History of every entry')}</summary>{showHistory && <MarkHistory id={id} key={saves} />}</details>
      {a.state === 'draft' && <details className="import"><summary>{t('Import from CSV')}</summary>
        <p className="muted">{t('Columns:')}{' '}<code>student_id</code>, <code>score</code>{t(', optional')}{' '}<code>status</code>{t('. Checked fully before anything is saved.')}</p>
        <textarea aria-label={t('CSV contents')} rows={4} value={csv} onChange={(e) => { setCsv(e.target.value); setIssues(null); }} placeholder={'student_id,score\nA-1,42'} />
        <div className="row"><button className="btn secondary" disabled={!csv || act.busy} onClick={() => checkCsv(true)}>{t('Check file')}</button><button className="btn" disabled={!csv || act.busy || issues === null || issues.length > 0} onClick={() => checkCsv(false)}>{t('Import')}</button></div>
        {issues && issues.length > 0 && <table className="table"><caption>{t('{n} problem(s)', { n: issues.length })}</caption><thead><tr><th>{t('Row')}</th><th>{t('Problem')}</th></tr></thead><tbody>{issues.map((i, k) => <tr key={k}><td>{i.row}</td><td>{i.message}</td></tr>)}</tbody></table>}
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
      <thead><tr><th>{t('Subject')}</th><th>{t('Marks')}</th><th>{t('Percent')}</th><th>{t('Grade')}</th></tr></thead>
      <tbody>
        {subjects.map((s) => (
          <tr key={s.subject}>
            <td><b>{s.subject}</b>{s.assessments?.length ? <details><summary>{t('{n} assessment', { n: s.assessments.length })}{s.assessments.length === 1 ? '' : 's'}</summary>
              <ul className="plain">{s.assessments.map((a, i) => <li key={i}>{a.name}: {a.status === 'scored' ? `${a.score} / ${a.max}` : a.status}{a.weight ? t(' (weight {weight})', { weight: a.weight }) : ''}</li>)}</ul></details> : null}</td>
            <td>{s.outOf ? `${s.obtained} / ${s.outOf}` : '-'}</td><td>{s.percent === null ? t('no result') : `${s.percent}%`}</td><td><b>{s.grade ?? '-'}</b>{s.result === 'fail' && <span className="muted">{' '}{t('below pass mark')}</span>}</td>
          </tr>))}
      </tbody>
      {overall && <tfoot><tr><th scope="row" colSpan={2}>{t('Overall')}{' '}<span className="muted">{t('(average of {subjects} subject', { subjects: overall.subjects })}{overall.subjects === 1 ? '' : 's'}{overall.of > overall.subjects ? t('; {n} with nothing to count left out', { n: overall.of - overall.subjects }) : ''})</span></th><td>{overall.percent}%</td><td><b>{overall.grade}</b>{overall.result && <span> {overall.result === 'pass' ? t('Pass') : t('Did not pass')}</span>}</td></tr></tfoot>}
    </table>
  );
}
const period = (c: Card['data']) => [c.termName ?? 'Whole year', c.yearName].filter(Boolean).join(', ');

/** Report cards: preview from released results, issue one or a whole class, reissue or withdraw with a reason. */
export function ReportCards() {
  const cards = useApi<{ reportCards: Card[] }>('/report-cards');
  const years = useApi<{ years: Year[] }>('/academic/years');
  const learners = useApi<{ learners: { id: string; name: string }[] }>('/learners');
  const classes = useApi<{ classes: { id: string; name: string; year: string | null }[] }>('/classes?past=1');
  const [yearId, setYearId] = useState('');
  const [prev, setPrev] = useState<{ learner: { name: string }; subjects: Subj[]; overall: Overall } | null>(null);
  const act = useAction();
  const year = years.data?.years.find((y) => y.id === yearId);
  const g = (f: HTMLFormElement, n: string) => (f.elements.namedItem(n) as HTMLInputElement).value;
  const body = (f: HTMLFormElement) => ({ yearId: g(f, 'yearId'), ...(g(f, 'termId') && { termId: g(f, 'termId') }), ...(g(f, 'passPercent') && { passPercent: Number(g(f, 'passPercent')) }) });
  const one = (f: HTMLFormElement) => ({ learnerId: g(f, 'learnerId'), ...body(f), ...(g(f, 'reason') && { reason: g(f, 'reason') }) });
  const period$ = (
    <><label>{t('Year')}<select name="yearId" required value={yearId} onChange={(e) => setYearId(e.target.value)}><option value="" disabled>{t('Choose…')}</option>{years.data?.years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</select></label>
      <label>{t('Term')}<select name="termId" defaultValue="" key={yearId}><option value="">{t('Whole year')}</option>{year?.terms.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      <label>{t('Pass mark % (optional)')}<input name="passPercent" type="number" min="0" max="100" step="any" inputMode="decimal" /></label></>
  );
  return (
    <>
      <PageHead title="Report cards" sub="Built only from marks already released. A new version withdraws the old one, with a reason." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget; act.run(async () => { setPrev(await api('POST', '/report-cards/preview', one(f))); }); }}>
        <LearnerSelect name="learnerId" label={t('Learner')} learners={learners.data?.learners ?? []} />
        {period$}
        <label>{t('Reason (only when reissuing)')}<input name="reason" maxLength={300} /></label>
        <button className="btn secondary" disabled={act.busy}>{t('Preview')}</button>
        <button type="button" className="btn" disabled={act.busy} onClick={(e) => { const f = (e.currentTarget as HTMLButtonElement).form!; if (!f.reportValidity()) return; act.run(async () => { await api('POST', '/report-cards/issue', one(f)); cards.reload(); return t('Report card issued.'); }); }}>{t('Issue')}</button>
      </form>
      {prev && (prev.subjects.length ? <ResultsTable caption={t('Preview for {name}', { name: prev.learner.name })} subjects={prev.subjects} overall={prev.overall} /> : <Status kind="info">{t('No released results yet for {name} in this period.', { name: prev.learner.name })}</Status>)}
      <details className="import"><summary>{t('Issue for a whole class')}</summary>
        <p className="muted">{t('Gives every learner in the class who has released results a first report card. Cards that already exist are left as they are.')}</p>
        <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget; act.run(async () => {
          const r = await api<{ issued: number; alreadyIssued: number; noResults: string[] }>('POST', '/report-cards/issue-class', { classId: g(f, 'classId'), ...body(f) });
          cards.reload(); return t('{issued} issued, {had} already had one.', { issued: r.issued, had: r.alreadyIssued }) + (r.noResults.length ? ` ${t('No released results yet for {names}.', { names: r.noResults.join(', ') })}` : ''); }); }}>
          <label>{t('Class')}<select name="classId" required defaultValue=""><option value="" disabled>{t('Choose…')}</option>{classes.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}{c.year ? ` (${c.year})` : ''}</option>)}</select></label>
          {period$}
          <button className="btn" disabled={act.busy}>{t('Issue for the class')}</button></form></details>
      {cards.loading ? <Loading /> : !cards.data?.reportCards.length ? <Empty title={t('No report cards issued')} /> : (
        <ul className="cards wide">{cards.data.reportCards.map((c) => (
          <li key={c.id} className="card static"><b>{c.learner}</b> <span className="muted">{period(c.data)}{t(', version {version}', { version: c.version })}{c.withdrawn ? t(', withdrawn: {withdrawnReason}', { withdrawnReason: c.withdrawnReason }) : ''}</span>
            <span>{c.data.subjects.map((s) => `${s.subject} ${s.grade ?? 'n/a'}`).join(' · ')}</span>
            {c.data.overall && <span><b>{t('Overall {percent}%, grade {grade}', { percent: c.data.overall.percent, grade: c.data.overall.grade })}{c.data.overall.result ? `, ${c.data.overall.result === 'pass' ? 'pass' : 'did not pass'}` : ''}</b></span>}
            <a className="btn secondary" href={`/api/v1/report-cards/${c.id}/pdf`} target="_blank" rel="noreferrer">{t('Report card PDF')}</a>
            {!c.withdrawn && <button className="btn secondary" disabled={act.busy} onClick={async () => { const reason = await promptDialog('Why is this card being withdrawn?', 'Reason', 'Withdraw'); if (reason && reason.length >= 3) act.run(async () => { await api('POST', `/report-cards/${c.id}/withdraw`, { reason }); cards.reload(); return t('Withdrawn.'); }); }}>{t('Withdraw')}</button>}</li>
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
      <FamilyProgressCards />
      {!list.length ? <Empty title={t('No results released yet')} hint={t('When the school issues a report card it appears here, with every subject.')} /> : list.map((c) => (
        <section key={c.id} className="panel">
          <h2>{c.learner}</h2>
          <ResultsTable caption={`${period(c.data)}${c.data.className ? `, ${c.data.className}` : ''}. ${t('Issued {date}.', { date: fmtTime(c.issuedAt) })}`} subjects={c.data.subjects} overall={c.data.overall} />
          <a className="btn secondary" href={`/api/v1/report-cards/${c.id}/pdf`} target="_blank" rel="noreferrer">{t('Print or save as PDF')}</a>
        </section>))}
    </>
  );
}
