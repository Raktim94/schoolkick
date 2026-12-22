import { t } from './i18n';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { Empty, Loading, PageHead, Status, useAction, useApi } from './ui';

type Lesson = { id: string; classId: string; class: string; subject: string | null; teacher: string; teacherId: string; room: string | null; period: string; day: string; status: 'scheduled' | 'substituted' | 'cancelled' | 'holiday'; substitute: string | null; holiday: string | null; reason: string | null };
type Week = { week: string; days: { day: string; weekday: number; lessons: Lesson[] }[] };
type Setup = { periods: { id: string; name: string; ordinal: number; startsAt: string; endsAt: string }[]; rooms: { id: string; name: string }[] };
const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const shift = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

/** Weekly timetable. Status is always written out (never colour only). Staff can schedule lessons and arrange substitutes. */
export function TimetableScreen({ staff }: { staff: boolean }) {
  const setup = useApi<Setup>('/timetable/setup');
  const classes = useApi<{ classes: { id: string; name: string }[] }>('/classes');
  const users = useApi<{ users: { id: string; name: string; roles: string[] }[] }>(staff ? '/users' : null);
  const [cls, setCls] = useState('mine');
  const [week, setWeek] = useState<string | undefined>();
  const tt = useApi<Week>(`/timetable/${cls === 'mine' ? 'mine' : `class/${cls}`}${week ? `?week=${week}` : ''}`);
  const act = useAction();
  const teachers = users.data?.users.filter((u) => u.roles.includes('teacher')) ?? [];
  const post = (path: string, fields: string[], ok: string, num: string[] = []) => (e: FormEvent) => {
    e.preventDefault(); const f = e.currentTarget as HTMLFormElement;
    act.run(async () => { await api('POST', path, Object.fromEntries(fields.map((n) => [n, num.includes(n) ? Number(val(e, n)) : val(e, n) || undefined]))); f.reset(); setup.reload(); tt.reload(); return ok; });
  };
  const [subFor, setSubFor] = useState<Lesson | null>(null);
  const dlg = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = dlg.current; if (!d) return; if (subFor && !d.open) d.showModal(); if (!subFor && d.open) d.close(); }, [subFor]);
  const submitSub = (e: FormEvent) => {
    e.preventDefault(); const l = subFor; if (!l) return;
    const to = val(e, 'to'), reason = val(e, 'reason');
    setSubFor(null);
    act.run(async () => { await api('POST', `/timetable/slots/${l.id}/substitute`, { day: l.day, substituteId: to || null, reason }); tt.reload(); return to ? t('Substitute arranged. Those affected are notified.') : t('Lesson cancelled. Those affected are notified.'); });
  };
  const todayIso = new Date().toLocaleDateString('en-CA');
  const fmtDay = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return (
    <>
      <PageHead title="Timetable" sub="The week at a glance. Clashes for a class, teacher or room are refused.">
        <label>{t('Show')}<select value={cls} onChange={(e) => setCls(e.target.value)}><option value="mine">{t('My lessons')}</option>{classes.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <button className="btn secondary" onClick={() => setWeek(shift(tt.data?.week ?? new Date().toISOString().slice(0, 10), -7))}>{t('Previous week')}</button>
        <button className="btn secondary" onClick={() => setWeek(undefined)}>{t('This week')}</button>
        <button className="btn secondary" onClick={() => setWeek(shift(tt.data?.week ?? new Date().toISOString().slice(0, 10), 7))}>{t('Next week')}</button>
      </PageHead>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {tt.loading && !tt.data ? <Loading /> : tt.error && !tt.data ? <Status kind="error">{tt.error}</Status> : tt.data && (
        <div className="week" role="list">{tt.data.days.filter((d) => d.lessons.length > 0 || d.weekday <= 5).map((d) => (
          <section key={d.day} role="listitem" className={`card static day${d.day === todayIso ? ' today' : ''}${d.lessons.length ? '' : ' empty-day'}`} aria-label={`${DAYS[d.weekday - 1]} ${d.day}`}>
            <b>{DAYS[d.weekday - 1]} <span className="muted">{fmtDay(d.day)}</span>{d.day === todayIso && <span className="tag">{t('Today')}</span>}</b>
            {d.lessons.length === 0 ? <span className="muted">{t('No lessons')}</span> : <ul className="plain">{d.lessons.map((l) => (
              <li key={l.id + l.day}><b>{l.period}</b> {l.subject ?? t('Lesson')} · {l.class} · {l.room ?? t('no room')}<br />
                <span className="muted">{l.status === 'substituted' ? t('Substitute: {substitute} (was {teacher})', { substitute: l.substitute, teacher: l.teacher }) : l.status === 'cancelled' ? t('Cancelled') : l.status === 'holiday' ? t('Holiday: {holiday}', { holiday: l.holiday }) : l.teacher}{l.reason ? `. ${l.reason}` : ''}</span>
                {staff && l.status !== 'holiday' && <> <button className="link" onClick={() => setSubFor(l)}>{t('Substitute or cancel')}</button></>}</li>))}</ul>}
          </section>))}</div>
      )}
      {staff && setup.data && <>
        <details className="import"><summary>{t('Periods and rooms ({n} periods, {n2} rooms)', { n: setup.data.periods.length, n2: setup.data.rooms.length })}</summary>
          {setup.data.periods.length > 0 && <table className="table"><thead><tr><th>#</th><th>{t('Period')}</th><th>{t('Time')}</th></tr></thead><tbody>{setup.data.periods.map((p) => <tr key={p.id}><td>{p.ordinal}</td><td>{p.name}</td><td>{t('{startsAt} to {endsAt}', { startsAt: p.startsAt, endsAt: p.endsAt })}</td></tr>)}</tbody></table>}
          <form className="row" onSubmit={post('/timetable/periods', ['name', 'ordinal', 'startsAt', 'endsAt'], 'Period added.', ['ordinal'])}>
            <label>{t('Name')}<input name="name" required maxLength={40} placeholder={t('Period 1')} /></label><label>{t('Number')}<input name="ordinal" type="number" min="1" max="20" required /></label>
            <label>{t('Starts')}<input name="startsAt" type="time" required /></label><label>{t('Ends')}<input name="endsAt" type="time" required /></label><button className="btn secondary">{t('Add period')}</button></form>
          <form className="row" onSubmit={post('/timetable/rooms', ['name'], 'Room added.')}><label>{t('Room')}<input name="name" required maxLength={60} /></label><button className="btn secondary">{t('Add room')}</button></form>
        </details>
        <details className="import"><summary>{t('Schedule a lesson')}</summary>
          {!setup.data.periods.length ? <Empty title={t('Add periods first')} /> : (
            <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', '/timetable/slots', { classId: val(e, 'classId'), teacherId: val(e, 'teacherId'), periodId: val(e, 'periodId'), weekday: Number(val(e, 'weekday')), roomId: val(e, 'roomId') || undefined }); f.reset(); tt.reload(); return t('Lesson scheduled.'); }); }}>
              <label>{t('Class')}<select name="classId" required defaultValue=""><option value="" disabled>{t('Choose…')}</option>{classes.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
              <label>{t('Teacher')}<select name="teacherId" required defaultValue=""><option value="" disabled>{t('Choose…')}</option>{teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
              <label>{t('Period')}<select name="periodId" required defaultValue=""><option value="" disabled>{t('Choose…')}</option>{setup.data.periods.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.startsAt})</option>)}</select></label>
              <label>{t('Day')}<select name="weekday" required>{DAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select></label>
              <label>{t('Room')}<select name="roomId" defaultValue=""><option value="">{t('No room')}</option>{setup.data.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
              <button className="btn">{t('Schedule')}</button></form>)}
        </details></>}
      <dialog ref={dlg} className="sub-dialog" onClose={() => setSubFor(null)} aria-labelledby="sub-h">
        {subFor && <form onSubmit={submitSub} className="sub-form">
          <h2 id="sub-h">{t('Substitute or cancel')}</h2>
          <p className="muted">{subFor.subject ?? t('Lesson')}{' '}{t('· {class} · {period} on {date}. Teacher now: {teacher}.', { class: subFor.class, period: subFor.period, date: fmtDay(subFor.day), teacher: subFor.teacher })}</p>
          <label>{t('Who covers it?')}<select name="to" defaultValue=""><option value="">{t('Nobody: cancel the lesson')}</option>{teachers.filter((t) => t.id !== subFor.teacherId).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label>{t('Reason')}<input name="reason" required maxLength={200} autoFocus placeholder={t('e.g. Sick leave')} autoComplete="off" /></label>
          <div className="row"><button className="btn">{t('Confirm')}</button><button type="button" className="btn secondary" onClick={() => setSubFor(null)}>{t('Keep as planned')}</button></div>
        </form>}
      </dialog>
    </>
  );
}
