import { t } from './i18n';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { Empty, Loading, PageHead, Status, useAction, useApi } from './ui';

const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;
type Sec = { id: string; code: string; title: string; credits: number; section: string; term: string; capacity: number; teacher: string | null; taken: number };

/** College: programmes, courses with prerequisites, sections, registration and final grades. */
export function CollegeScreen({ staff }: { staff: boolean }) {
  const progs = useApi<{ programmes: { id: string; name: string; creditsRequired: number; maxCreditsPerTerm: number }[] }>('/college/programmes');
  const courses = useApi<{ courses: { id: string; code: string; title: string; credits: number; prerequisites: string[]; programmes: { programme: string; kind: string }[] }[] }>('/college/courses');
  const secs = useApi<{ sections: Sec[] }>('/college/sections');
  const years = useApi<{ years: { name: string; terms: { id: string; name: string }[] }[] }>('/academic/years');
  const users = useApi<{ users: { id: string; name: string; roles: string[] }[] }>(staff ? '/users' : null);
  const learners = useApi<{ learners: { id: string; name: string }[] }>(staff ? '/learners' : null);
  const [open, setOpen] = useState('');
  const roster = useApi<{ roster: { registrationId: string; learnerId: string; name: string; letter: string | null }[] }>(open ? `/college/sections/${open}/roster` : null);
  const scale = useApi<{ scale: { letter: string; points: number }[] }>('/college/grade-scale');
  const act = useAction();
  const post = (path: string, fields: Record<string, string>, num: string[], ok: string, after: () => void) => (e: FormEvent) => {
    e.preventDefault(); const f = e.currentTarget as HTMLFormElement;
    act.run(async () => { await api('POST', path, Object.fromEntries(Object.entries(fields).map(([k, n]) => { const v = val(e, n); return [k, v === '' ? undefined : num.includes(k) ? Number(v) : v]; }))); f.reset(); after(); return ok; });
  };
  const terms = years.data?.years.flatMap((y) => y.terms.map((t) => ({ id: t.id, name: `${y.name} ${t.name}` }))) ?? [];
  const Sel = ({ name, label, list, required = true }: { name: string; label: string; list?: { id: string; name: string }[]; required?: boolean }) => <label>{label}<select name={name} required={required} defaultValue=""><option value="" disabled={required}>{required ? t('Choose…') : t('None')}</option>{list?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>;
  return (
    <>
      <PageHead title="College" sub="Programmes, courses, sections and grades. Registration checks seats, prerequisites and the credit limit." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {staff && <details className="import"><summary>{t('Set up programmes and courses')}</summary>
        <form className="row" onSubmit={post('/college/programmes', { name: 'name', durationTerms: 'terms', creditsRequired: 'credits', maxCreditsPerTerm: 'max' }, ['durationTerms', 'creditsRequired', 'maxCreditsPerTerm'], 'Programme created.', progs.reload)}>
          <label>{t('Programme')}<input name="name" required maxLength={120} /></label><label>{t('Terms')}<input name="terms" type="number" min="1" required /></label><label>{t('Credits to graduate')}<input name="credits" type="number" min="1" step="any" required /></label><label>{t('Max credits per term')}<input name="max" type="number" min="1" step="any" defaultValue={24} /></label><button className="btn secondary">{t('Create')}</button></form>
        <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', '/college/courses', { code: val(e, 'code'), title: val(e, 'title'), credits: Number(val(e, 'credits')), programmeId: val(e, 'prog') || undefined, kind: val(e, 'kind'), prerequisites: val(e, 'pre').split(',').map((x) => x.trim()).filter(Boolean) }); f.reset(); courses.reload(); return t('Course created.'); }); }}>
          <label>{t('Code')}<input name="code" required maxLength={20} /></label><label>{t('Title')}<input name="title" required maxLength={150} /></label><label>{t('Credits')}<input name="credits" type="number" min="0.5" step="any" required /></label>
          <Sel name="prog" label={t('Programme')} list={progs.data?.programmes} required={false} /><label>{t('Kind')}<select name="kind"><option value="core">{t('Core')}</option><option value="elective">{t('Elective')}</option></select></label><label>{t('Prerequisite codes (comma separated)')}<input name="pre" /></label><button className="btn secondary">{t('Create course')}</button></form>
        <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', '/college/sections', { courseId: val(e, 'course'), termId: val(e, 'term'), code: val(e, 'code') || 'A', teacherId: val(e, 'teacher') || undefined, capacity: Number(val(e, 'cap')) }); f.reset(); secs.reload(); return t('Section opened.'); }); }}>
          <Sel name="course" label={t('Course')} list={courses.data?.courses.map((c) => ({ id: c.id, name: `${c.code} ${c.title}` }))} /><Sel name="term" label={t('Term')} list={terms} /><label>{t('Section')}<input name="code" maxLength={10} placeholder="A" /></label>
          <Sel name="teacher" label={t('Teacher')} list={users.data?.users.filter((u) => u.roles.includes('teacher'))} required={false} /><label>{t('Seats')}<input name="cap" type="number" min="1" required /></label><button className="btn secondary">{t('Open section')}</button></form>
      </details>}
      <h2>{t('Sections')}</h2>
      {secs.loading && !secs.data ? <Loading /> : !secs.data?.sections.length ? <Empty title={t('No sections yet')} /> : <ul className="cards wide">{secs.data.sections.map((s) => (
        <li key={s.id} className="card static"><b>{s.code} {s.title}</b> <span className="muted">{t('section {section} · {term} · {credits} credits', { section: s.section, term: s.term, credits: s.credits })}</span><span>{t('{taken} of {capacity} seats taken', { taken: s.taken, capacity: s.capacity })}{s.teacher ? ` · ${s.teacher}` : ''}</span>
          {staff && <form className="row" onSubmit={(e) => { e.preventDefault(); act.run(async () => { await api('POST', `/college/sections/${s.id}/register`, { learnerId: val(e, 'l') }); secs.reload(); roster.reload(); return t('Registered.'); }); }}><label>{t('Register')}<select name="l" required defaultValue=""><option value="" disabled>{t('Choose a learner…')}</option>{learners.data?.learners.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label><button className="btn secondary">{t('Register')}</button></form>}
          <button className="btn secondary" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? '' : s.id)}>{open === s.id ? t('Close class list') : t('Class list and grades')}</button>
          {open === s.id && (roster.loading && !roster.data ? <Loading /> : <ul className="plain">{roster.data?.roster.map((r) => <li key={r.registrationId}>{r.name}: <select aria-label={t('Grade for {name}', { name: r.name })} value={r.letter ?? ''} onChange={(e) => { const letter = e.target.value; const reason = r.letter ? prompt(`Why is ${r.name}'s grade changing from ${r.letter} to ${letter}?`) : undefined; if (r.letter && !reason) return; act.run(async () => { await api('PUT', `/college/sections/${s.id}/grades`, { entries: [{ learnerId: r.learnerId, letter, reason }] }); roster.reload(); return t('Grade saved.'); }); }}><option value="" disabled>{t('Not graded')}</option>{scale.data?.scale.map((g) => <option key={g.letter} value={g.letter}>{g.letter} ({g.points})</option>)}</select></li>)}</ul>)}</li>))}</ul>}
      <h2>{t('Courses')}</h2>
      {courses.data?.courses.length ? <table className="table"><thead><tr><th>{t('Code')}</th><th>{t('Title')}</th><th>{t('Credits')}</th><th>{t('Needs')}</th><th>{t('Programmes')}</th></tr></thead><tbody>{courses.data.courses.map((c) => <tr key={c.id}><td>{c.code}</td><td>{c.title}</td><td>{c.credits}</td><td>{c.prerequisites.join(', ') || '—'}</td><td>{c.programmes.map((p) => `${p.programme} (${p.kind})`).join(', ') || '—'}</td></tr>)}</tbody></table> : <Empty title={t('No courses yet')} />}
    </>
  );
}

type Tr = { learner: { name: string; studentId: string | null }; terms: { term: string; gpa: number | null; creditsAttempted: number; courses: { code: string; title: string; credits: number; letter: string }[] }[]; cgpa: number | null; creditsEarned: number; backlogs: { code: string; title: string; letter: string }[] };
type Audit = { programme: string; creditsRequired: number; creditsEarned: number; creditsRemaining: number; coreRemaining: { code: string; title: string }[]; eligibleToGraduate: boolean };
/** Transcript and degree audit for one learner. Viewing is audited on the server. */
export function TranscriptScreen() {
  const learners = useApi<{ learners: { id: string; name: string }[] }>('/learners');
  const [id, setId] = useState('');
  const tr = useApi<Tr>(id ? `/learners/${id}/transcript` : null);
  const da = useApi<Audit>(id ? `/learners/${id}/degree-audit` : null);
  return (
    <>
      <PageHead title="Transcripts" sub="Grades by term, GPA, backlogs and progress to the degree. Every view is recorded in the audit log." />
      <label>{t('Learner')}<select value={id} onChange={(e) => setId(e.target.value)}><option value="">{t('Choose…')}</option>{learners.data?.learners.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      {id && tr.data && <>
        <p><b>{tr.data.learner.name}</b>{' '}{t('· CGPA')}{' '}{tr.data.cgpa ?? 'n/a'}{' '}{t('· {creditsEarned} credits earned', { creditsEarned: tr.data.creditsEarned })}</p>
        {tr.data.backlogs.length > 0 && <Status kind="error">{t('Backlogs:')}{' '}{tr.data.backlogs.map((b) => `${b.code} (${b.letter})`).join(', ')}</Status>}
        {tr.data.terms.map((tm) => <table className="table" key={tm.term}><caption>{t('{term}: GPA', { term: tm.term })}{' '}{tm.gpa ?? 'n/a'}{' '}{t('over {creditsAttempted} credits', { creditsAttempted: tm.creditsAttempted })}</caption><thead><tr><th>{t('Course')}</th><th>{t('Credits')}</th><th>{t('Grade')}</th></tr></thead><tbody>{tm.courses.map((c) => <tr key={c.code}><td>{c.code} {c.title}</td><td>{c.credits}</td><td>{c.letter}</td></tr>)}</tbody></table>)}
        {!tr.data.terms.length && <Empty title={t('No grades yet')} />}</>}
      {id && da.data && <section className="card static"><b>{t('Degree audit: {programme}', { programme: da.data.programme })}</b><span>{t('{creditsEarned} of {creditsRequired} credits ({creditsRemaining} to go).', { creditsEarned: da.data.creditsEarned, creditsRequired: da.data.creditsRequired, creditsRemaining: da.data.creditsRemaining })}</span><span>{da.data.eligibleToGraduate ? t('Eligible to graduate.') : t('Core courses remaining: {list}.', { list: da.data.coreRemaining.map((c) => c.code).join(', ') || t('none') })}</span></section>}
      {id && da.error && !da.data && <p className="muted">{da.error}</p>}
    </>
  );
}
