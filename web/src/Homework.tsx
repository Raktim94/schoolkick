import { t } from './i18n';
import { Link } from './router';
import { EditBox } from './Corrections';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { Empty, fmtTime, Loading, PageHead, Status, useAction, useApi } from './ui';

const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;
type Hw = { id: string; title: string; details: string | null; link: string | null; dueOn: string; class: string; classId: string; subject: string | null; learners: number; done: number };

/** Homework, syllabus coverage and lesson plans for teachers and staff. */
export function HomeworkScreen() {
  const classes = useApi<{ classes: { id: string; name: string }[] }>('/classes');
  const subjects = useApi<{ subjects: { id: string; name: string }[] }>('/subjects');
  const hw = useApi<{ homework: Hw[] }>('/homework');
  const cov = useApi<{ coverage: { classId: string; class: string; subject: string; units: number; percent: number; teachers: string[]; unitList: { id: string; title: string; percent: number }[] }[] }>('/syllabus/coverage');
  const plans = useApi<{ plans: { id: string; day: string; title: string; objectives: string | null; class: string; subject: string | null; author: string }[] }>('/lesson-plans');
  const [open, setOpen] = useState('');
  const sheet = useApi<{ roster: { learnerId: string; name: string }[] }>(open ? `/classes/${hw.data?.homework.find((h) => h.id === open)?.classId}/attendance` : null);
  const act = useAction();
  const add = (path: string, f: Record<string, string>, ok: string, after: () => void) => (e: FormEvent) => {
    e.preventDefault(); const form = e.currentTarget as HTMLFormElement;
    act.run(async () => { await api('POST', path, Object.fromEntries(Object.entries(f).map(([k, n]) => [k, val(e, n) || undefined]))); form.reset(); after(); return ok; });
  };
  const mark = (h: Hw, learnerId: string, status: string) => act.run(async () => { await api('PUT', `/homework/${h.id}/status`, { marks: [{ learnerId, status }] }); hw.reload(); return t('Saved.'); });
  const Pick = ({ name, list, label }: { name: string; list?: { id: string; name: string }[]; label: string }) => <label>{label}<select name={name} required defaultValue=""><option value="" disabled>{t('Choose…')}</option>{list?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>;
  return (
    <>
      <PageHead title="Homework" sub="Set homework, track who handed it in, and keep syllabus coverage honest. Families are told with generic wording only." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <form className="row" onSubmit={add('/homework', { classId: 'classId', subjectId: 'subjectId', title: 'title', details: 'details', link: 'link', dueOn: 'dueOn' }, 'Homework set. Families are notified.', hw.reload)}>
        <Pick name="classId" list={classes.data?.classes} label={t('Class')} />
        <label>{t('Subject')}<select name="subjectId" defaultValue=""><option value="">{t('Any')}</option>{subjects.data?.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>{t('Title')}<input name="title" required maxLength={150} /></label><label>{t('Details')}<input name="details" maxLength={2000} /></label>
        <label>{t('Link (optional)')}<input name="link" type="url" /></label><label>{t('Due')}<input name="dueOn" type="date" required /></label><button className="btn" disabled={act.busy}>{t('Set homework')}</button>
      </form>
      {hw.loading && !hw.data ? <Loading /> : !hw.data?.homework.length ? <Empty title={t('No homework yet')} /> : (
        <ul className="cards wide">{hw.data.homework.map((h) => (
          <li key={h.id} className="card static"><b>{h.title}</b><span className="muted">{h.class}{h.subject ? ` · ${h.subject}` : ''}{' '}{t('· due {dueOn}', { dueOn: h.dueOn })}</span><span>{t('{done} of {learners} done', { done: h.done, learners: h.learners })}</span>
            <button className="btn secondary" aria-expanded={open === h.id} onClick={() => setOpen(open === h.id ? '' : h.id)}>{open === h.id ? t('Close list') : t('Mark who handed in')}</button>
            {open === h.id && (sheet.loading && !sheet.data ? <Loading /> : <ul className="plain">{sheet.data?.roster.map((r) => <li key={r.learnerId}>{r.name} <select aria-label={t('Status for {name}', { name: r.name })} defaultValue="" onChange={(e) => e.target.value && mark(h, r.learnerId, e.target.value)}><option value="">{t('Choose…')}</option><option value="done">{t('Done')}</option><option value="late">{t('Late')}</option><option value="missing">{t('Missing')}</option></select></li>)}</ul>)}
            <EditBox title={h.title} path={`/homework/${h.id}/update`} done={hw.reload} remove={{ path: `/homework/${h.id}/delete`, ask: 'Delete this homework? You can undo it.' }} fields={[
              { name: 'title', label: 'Title', value: h.title, required: true, max: 150 }, { name: 'details', label: 'Details', value: h.details, type: 'textarea', max: 2000 },
              { name: 'link', label: 'Link (optional)', value: h.link, type: 'url', max: 500 }, { name: 'dueOn', label: 'Due', value: h.dueOn, type: 'date', required: true }]} /></li>))}</ul>
      )}
      <h2>{t('Syllabus coverage')}</h2>
      <form className="row" onSubmit={add('/syllabus/units', { classId: 'classId', subjectId: 'subjectId', title: 'title' }, 'Unit added.', cov.reload)}>
        <Pick name="classId" list={classes.data?.classes} label={t('Class')} /><Pick name="subjectId" list={subjects.data?.subjects} label={t('Subject')} /><label>{t('Unit')}<input name="title" required maxLength={150} /></label><button className="btn secondary">{t('Add unit')}</button></form>
      {!cov.data?.coverage.length ? <Empty title={t('No syllabus units yet')} /> : <ul className="cards wide">{cov.data.coverage.map((c) => (
        <li key={c.classId + c.subject} className="card static"><b>{c.class} · {c.subject}</b><span>{t('{percent}% covered across {units} unit(s). Teachers:', { percent: c.percent, units: c.units })}{' '}{c.teachers.join(', ') || t('none')}</span>
          <ul className="plain">{c.unitList.map((u) => <li key={u.id}>{u.title}: <label className="inline">{t('covered %')}{' '}<input type="number" min="0" max="100" defaultValue={u.percent} style={{ width: '5rem' }} onBlur={(e) => { if (Number(e.target.value) !== u.percent) act.run(async () => { await api('PUT', `/syllabus/units/${u.id}/progress`, { percent: Number(e.target.value) }); cov.reload(); return t('Progress saved.'); }); }} /></label></li>)}</ul></li>))}</ul>}
      <h2>{t('Lesson plans')}</h2>
      <form className="row" onSubmit={add('/lesson-plans', { classId: 'classId', subjectId: 'subjectId', day: 'day', title: 'title', objectives: 'objectives' }, 'Lesson plan saved.', plans.reload)}>
        <Pick name="classId" list={classes.data?.classes} label={t('Class')} /><label>{t('Day')}<input name="day" type="date" required /></label><label>{t('Title')}<input name="title" required maxLength={150} /></label><label>{t('Objectives')}<input name="objectives" maxLength={2000} /></label><button className="btn secondary">{t('Save plan')}</button></form>
      {plans.data?.plans.length ? <ul className="plain">{plans.data.plans.map((p) => <li key={p.id}><b>{p.day}</b> {p.class}: {p.title}{p.objectives ? `. ${p.objectives}` : ''} <span className="muted">({p.author})</span></li>)}</ul> : <p className="muted">{t('No lesson plans yet.')}</p>}
    </>
  );
}

/** What the family sees: homework for their children's classes only. */
export function GuardianHomework() {
  const d = useApi<{ homework: { id: string; title: string; details: string | null; link: string | null; dueOn: string; learner: string; class: string; subject: string | null; status: string | null }[] }>('/guardian/homework');
  return (
    <>
      <PageHead title="Homework" sub="Set for your children's classes." />
      {d.loading && !d.data ? <Loading /> : !d.data?.homework.length ? <Empty title={t('No homework right now')} /> : <ul className="cards wide">{d.data.homework.map((h) => (
        <li key={h.id + h.learner} className="card static"><b>{h.title}</b><span className="muted">{h.learner} · {h.class}{h.subject ? ` · ${h.subject}` : ''}{' '}{t('· due {dueOn}', { dueOn: h.dueOn })}</span>{h.details && <span>{h.details}</span>}{h.link && <a className="link" href={h.link} rel="noopener noreferrer" target="_blank">{t('Open the worksheet')}</a>}<span>{t('Status:')}{' '}{h.status ? { done: 'Handed in', late: 'Handed in late', missing: 'Not handed in' }[h.status] : t('Not marked yet')}</span></li>))}</ul>}
    </>
  );
}

type Ann = { id: string; title: string; body: string; state: string; publishAt: string | null; publishedAt: string | null; author: string; reads: number; recipients: number; audience: { kind: string; classIds?: string[] } };
/** Staff write and publish notices; families read them. */
export function NoticesScreen({ staff }: { staff: boolean }) {
  const list = useApi<{ announcements: Ann[] }>('/announcements');
  const classes = useApi<{ classes: { id: string; name: string }[] }>('/classes');
  const act = useAction();
  const create = (e: FormEvent) => {
    e.preventDefault(); const f = e.currentTarget as HTMLFormElement; const sel = [...(f.elements.namedItem('classIds') as HTMLSelectElement).selectedOptions].map((o) => o.value);
    act.run(async () => { await api('POST', '/announcements', { title: val(e, 'title'), body: val(e, 'body'), audience: val(e, 'to') === 'all' ? { kind: 'all' } : { kind: 'class', classIds: sel }, ...(val(e, 'at') && { publishAt: new Date(val(e, 'at')).toISOString() }) }); f.reset(); list.reload(); return t('Saved as a draft. Publish it when ready.'); });
  };
  return (
    <>
      <PageHead title="Notices" sub="Families see notices addressed to their children's classes. Everything is sent through the outbox with generic wording." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <form className="row" onSubmit={create}>
        <label>{t('Title')}<input name="title" required maxLength={150} /></label><label>{t('Message')}<textarea name="body" required maxLength={4000} rows={3} /></label>
        <label>{t('To')}<select name="to" defaultValue={staff ? 'all' : 'class'}>{staff && <option value="all">{t('All families')}</option>}<option value="class">{t('Selected classes')}</option></select></label>
        <label>{t('Classes (if selected)')}<select name="classIds" multiple size={4}>{classes.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>{t('Send later (optional)')}<input name="at" type="datetime-local" /></label><button className="btn" disabled={act.busy}>{t('Save draft')}</button></form>
      {list.loading && !list.data ? <Loading /> : !list.data?.announcements.length ? <Empty title={t('No notices yet')} /> : <ul className="cards wide">{list.data.announcements.map((a) => (
        <li key={a.id} className="card static"><b>{a.title}</b><span className="muted">{a.author} · {a.state === 'published' ? t('published {date}', { date: fmtTime(a.publishedAt!) }) : a.publishAt ? t('scheduled {date}', { date: fmtTime(a.publishAt) }) : t('draft')} · {a.audience.kind === 'all' ? t('all families') : t('{n} class(es)', { n: a.audience.classIds?.length })}</span><span>{a.body}</span>
          <Link className="link" to={`/notices/${a.id}/print`}>{t('Print')}</Link>
          {a.state === 'published' ? <span>{t('{reads} read of {recipients} families reached', { reads: a.reads, recipients: a.recipients })}</span> : <button className="btn secondary" disabled={act.busy} onClick={() => act.run(async () => { await api('POST', `/announcements/${a.id}/publish`); list.reload(); return t('Published. Families are notified.'); })}>{t('Publish now')}</button>}
          {a.state === 'draft' && <EditBox title={a.title} path={`/announcements/${a.id}/update`} done={list.reload} remove={{ path: `/announcements/${a.id}/delete`, ask: 'Delete this draft notice? You can undo it.' }} fields={[
            { name: 'title', label: 'Title', value: a.title, required: true, max: 150 }, { name: 'body', label: 'Message', value: a.body, type: 'textarea', required: true, max: 4000 }]} />}</li>))}</ul>}
    </>
  );
}

export function GuardianNotices() {
  const list = useApi<{ announcements: { id: string; title: string; body: string; publishedAt: string; read: boolean }[] }>('/guardian/announcements');
  return (
    <>
      <PageHead title="Notices" sub="From your child's school." />
      {list.loading && !list.data ? <Loading /> : !list.data?.announcements.length ? <Empty title={t('No notices')} /> : <ul className="cards wide">{list.data.announcements.map((a) => (
        <li key={a.id} className="card static"><b>{a.title}</b><span className="muted">{fmtTime(a.publishedAt)}{a.read ? '' : t(' · new')}</span><span>{a.body}</span>
          <Link className="link" to={`/notices/${a.id}/print`}>{t('Print')}</Link>
          {!a.read && <button className="btn secondary" onClick={() => api('POST', `/guardian/announcements/${a.id}/read`).then(list.reload)}>{t('Mark as read')}</button>}</li>))}</ul>}
    </>
  );
}
