import { EditBox } from './Corrections';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { Empty, Loading, PageHead, Status, useAction, useApi } from './ui';

type Program = { id: string; name: string; capacity: number; held: number; pipeline: Record<string, number>; requirements: { id: string; name: string; required: boolean }[] };
type App = { id: string; programId: string; child: string; guardian: string; guardianEmail: string; state: string; documentsOutstanding: number; erased: boolean };
const COLUMNS = ['enquiry', 'applied', 'review', 'waitlisted', 'offered', 'accepted', 'enrolled'] as const;
const LABEL: Record<string, string> = { enquiry: 'Enquiry', applied: 'Applied', review: 'In review', waitlisted: 'Waitlist', offered: 'Offered', accepted: 'Accepted', enrolled: 'Enrolled', declined: 'Declined', withdrawn: 'Withdrawn' };
const NEXT: Record<string, string[]> = { enquiry: ['applied', 'withdrawn'], applied: ['review', 'withdrawn'], review: ['offered', 'waitlisted', 'declined'], waitlisted: ['offered', 'withdrawn'], offered: ['accepted', 'declined', 'withdrawn'], accepted: ['enrolled', 'withdrawn'] };
const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;

/** Admissions pipeline: seat counts per programme, a column per stage, and the allowed next steps on each card. */
export function AdmissionsScreen() {
  const programs = useApi<{ programs: Program[] }>('/admissions/programs');
  const [pid, setPid] = useState('');
  const apps = useApi<{ applications: App[] }>(`/admissions/applications${pid ? `?programId=${pid}` : ''}`);
  const classes = useApi<{ classes: { id: string; name: string }[] }>('/classes');
  const act = useAction();
  const reload = () => { programs.reload(); apps.reload(); };
  const move = (a: App, to: string) => act.run(async () => { await api('POST', `/admissions/applications/${a.id}/transition`, { to }); reload(); return `${a.child}: ${LABEL[to]}.`; });
  const enrol = (a: App, classId: string) => act.run(async () => { await api('POST', `/admissions/applications/${a.id}/enrol`, { classId }); reload(); return `${a.child} is now a learner.`; });
  const mk = (path: string, fields: Record<string, string>, ok: string, num: string[] = []) => (e: FormEvent) => {
    e.preventDefault(); const f = e.currentTarget as HTMLFormElement;
    act.run(async () => { await api('POST', path, Object.fromEntries(Object.entries(fields).map(([k2, n]) => [k2, num.includes(k2) ? Number(val(e, n)) : val(e, n) || undefined]))); f.reset(); reload(); return ok; });
  };
  const list = apps.data?.applications ?? [];
  return (
    <>
      <PageHead title="Admissions" sub="Move each application one step at a time. Offers stop when a programme is full.">
        <label>Programme<select value={pid} onChange={(e) => setPid(e.target.value)}><option value="">All</option>{programs.data?.programs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      </PageHead>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {programs.loading && !programs.data ? <Loading /> : (
        <ul className="cards">{programs.data?.programs.map((p) => <li key={p.id} className="card static"><b>{p.name}</b><span>{p.held} of {p.capacity} seats held</span><span className="muted">{p.requirements.length} documents on the checklist</span></li>)}</ul>
      )}
      <details className="import" open={!programs.data?.programs.length}><summary>New programme or enquiry</summary>
        <form className="row" onSubmit={mk('/admissions/programs', { name: 'name', capacity: 'capacity' }, 'Programme created.', ['capacity'])}><label>Programme<input name="name" required maxLength={80} placeholder="Class 1 intake 2027" /></label><label>Seats<input name="capacity" type="number" min="0" required /></label><button className="btn secondary">Create programme</button></form>
        {programs.data?.programs.length ? <form className="row" onSubmit={mk('/admissions/applications', { programId: 'programId', childName: 'childName', guardianName: 'guardianName', guardianEmail: 'guardianEmail' }, 'Enquiry recorded.')}>
          <label>Programme<select name="programId" required defaultValue=""><option value="" disabled>Choose…</option>{programs.data.programs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label>Child<input name="childName" required minLength={2} /></label><label>Guardian<input name="guardianName" required minLength={2} /></label><label>Guardian email<input name="guardianEmail" type="email" required /></label><button className="btn">Record enquiry</button></form> : null}
      </details>
      {apps.loading && !apps.data ? <Loading /> : !list.length ? <Empty title="No applications yet" hint="Record an enquiry above." /> : (
        <div className="board">{COLUMNS.map((c) => { const col = list.filter((a) => a.state === c); return (
          <section key={c} className="card static" aria-label={`${LABEL[c]}, ${col.length}`}><b>{LABEL[c]} <span className="muted">({col.length})</span></b>
            <ul className="plain">{col.map((a) => (
              <li key={a.id}><b>{a.erased ? 'Erased' : a.child}</b><br /><span className="muted">{a.erased ? '' : a.guardian}{a.documentsOutstanding ? ` · ${a.documentsOutstanding} document${a.documentsOutstanding === 1 ? '' : 's'} outstanding` : ''}</span>
                {!a.erased && a.state !== 'enrolled' && <EditBox title={a.child} path={`/admissions/applications/${a.id}/update`} done={reload} fields={[
                  { name: 'childName', label: 'Child', value: a.child, required: true, max: 120 }, { name: 'guardianName', label: 'Guardian', value: a.guardian, required: true, max: 120 },
                  { name: 'guardianEmail', label: 'Guardian email', value: a.guardianEmail, type: 'email', required: true }]} />}
                {(NEXT[a.state] ?? []).length > 0 && <div className="row">{NEXT[a.state]!.map((to) => <button key={to} className="btn secondary" disabled={act.busy} onClick={() => move(a, to)}>{LABEL[to]}</button>)}</div>}
                {a.state === 'accepted' && <label>Enrol in<select defaultValue="" onChange={(e) => e.target.value && enrol(a, e.target.value)}><option value="">Choose a class…</option>{classes.data?.classes.map((k2) => <option key={k2.id} value={k2.id}>{k2.name}</option>)}</select></label>}</li>))}</ul></section>); })}</div>
      )}
    </>
  );
}
