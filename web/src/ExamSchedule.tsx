import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { Empty, Loading, PageHead, Status, useAction, useApi } from './ui';

const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;
type Sess = { id: string; name: string; day: string; startsAt: string; endsAt: string; class: string; subject: string; room: string | null; capacity: number | null; seated: number; invigilators: string[] };
type Stats = { assessments: number; entries: number; passRate: number | null; gradeDistribution: Record<string, number>; subjectAverages: { subject: string; average: number }[]; top: { name: string; percent: number }[]; bottom: { name: string; percent: number }[] };

/** Exam timetable, seating, invigilators, and result analytics from released marks. */
export function ExamSchedule() {
  const sessions = useApi<{ sessions: Sess[] }>('/exam-sessions');
  const classes = useApi<{ classes: { id: string; name: string }[] }>('/classes');
  const subjects = useApi<{ subjects: { id: string; name: string }[] }>('/subjects');
  const setup = useApi<{ rooms: { id: string; name: string }[] }>('/timetable/setup');
  const users = useApi<{ users: { id: string; name: string; roles: string[] }[] }>('/users');
  const years = useApi<{ years: { id: string; name: string; terms: { id: string; name: string }[] }[] }>('/academic/years');
  const [aClass, setAClass] = useState(''), [aTerm, setATerm] = useState('');
  const stats = useApi<{ current: Stats; previous: (Stats & { termId: string }) | null; basis: string }>(aClass ? `/analytics/results?classId=${aClass}${aTerm ? `&termId=${aTerm}` : ''}` : null);
  const [seat, setSeat] = useState('');
  const plan = useApi<{ seats: { seatNo: number; name: string; studentId: string | null }[] }>(seat ? `/exam-sessions/${seat}/seating` : null);
  const act = useAction();
  const teachers = users.data?.users.filter((u) => u.roles.includes('teacher')) ?? [];
  const run = (fn: () => Promise<unknown>, ok: string) => act.run(async () => { await fn(); sessions.reload(); plan.reload(); return ok; });
  const terms = years.data?.years.flatMap((y) => y.terms.map((t) => ({ id: t.id, name: `${y.name} ${t.name}` }))) ?? [];
  return (
    <>
      <PageHead title="Exam schedule" sub="Clashes are refused: one class, room, learner or invigilator cannot be in two places at the same time." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; void run(async () => { await api('POST', '/exam-sessions', { name: val(e, 'name'), classId: val(e, 'classId'), subjectId: val(e, 'subjectId'), roomId: val(e, 'roomId') || undefined, day: val(e, 'day'), startsAt: val(e, 'from'), endsAt: val(e, 'to') }); f.reset(); }, 'Exam scheduled.'); }}>
        <label>Name<input name="name" required maxLength={120} placeholder="Term 1 exam" /></label>
        <label>Class<select name="classId" required defaultValue=""><option value="" disabled>Choose…</option>{classes.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>Subject<select name="subjectId" required defaultValue=""><option value="" disabled>Choose…</option>{subjects.data?.subjects.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>Room<select name="roomId" defaultValue=""><option value="">No room yet</option>{setup.data?.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        <label>Day<input name="day" type="date" required /></label><label>From<input name="from" type="time" required /></label><label>To<input name="to" type="time" required /></label><button className="btn" disabled={act.busy}>Schedule</button></form>
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; void run(async () => { await api('PUT', `/rooms/${val(e, 'room')}/capacity`, { capacity: Number(val(e, 'cap')) }); f.reset(); }, 'Capacity saved.'); }}>
        <label>Room<select name="room" required defaultValue=""><option value="" disabled>Choose…</option>{setup.data?.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label><label>Seats<input name="cap" type="number" min="1" required /></label><button className="btn secondary">Set capacity</button></form>
      {sessions.loading && !sessions.data ? <Loading /> : !sessions.data?.sessions.length ? <Empty title="No exams scheduled" /> : (
        <table className="table"><thead><tr><th>When</th><th>Exam</th><th>Room</th><th>Seats</th><th>Invigilators</th><th /></tr></thead><tbody>{sessions.data.sessions.map((s) => (
          <tr key={s.id}><td>{s.day}<br />{s.startsAt} to {s.endsAt}</td><td>{s.name}<br /><span className="muted">{s.class} · {s.subject}</span></td><td>{s.room ?? '—'}{s.capacity ? ` (${s.capacity})` : ''}</td><td>{s.seated || '—'}</td><td>{s.invigilators.join(', ') || '—'}</td>
            <td>{!s.seated && <button className="btn secondary" onClick={() => run(() => api('POST', `/exam-sessions/${s.id}/seating`), 'Seats allocated.')}>Allocate seats</button>} {s.seated > 0 && <button className="link" onClick={() => setSeat(seat === s.id ? '' : s.id)}>{seat === s.id ? 'Hide seats' : 'Seating plan'}</button>}
              <label>Invigilator<select defaultValue="" onChange={(e) => { const v = e.target.value; e.target.value = ''; if (v) void run(() => api('POST', `/exam-sessions/${s.id}/invigilators`, { userId: v }), 'Invigilator assigned.'); }}><option value="">Add…</option>{teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
              <button className="link" onClick={() => { if (confirm('Remove this exam, its seats and invigilators?')) void run(() => api('POST', `/exam-sessions/${s.id}/remove`), 'Removed.'); }}>Remove</button></td></tr>))}</tbody></table>
      )}
      {seat && plan.data && <><h2>Seating plan</h2><ol className="plain">{plan.data.seats.map((s) => <li key={s.seatNo}>Seat {s.seatNo}: {s.name} {s.studentId ? <span className="muted">{s.studentId}</span> : null}</li>)}</ol></>}
      <h2>Result analytics</h2>
      <div className="row"><label>Class<select value={aClass} onChange={(e) => setAClass(e.target.value)}><option value="">Choose…</option>{classes.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>Term<select value={aTerm} onChange={(e) => setATerm(e.target.value)}><option value="">No term</option>{terms.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label></div>
      {stats.data && (['current', 'previous'] as const).map((w) => { const s = stats.data![w]; return s && (
        <section key={w} className="card static" aria-label={w === 'current' ? 'This term' : 'Previous term'}><b>{w === 'current' ? 'This term' : 'Previous term'}</b>
          {s.entries === 0 ? <span>No released marks.</span> : <><span>Pass rate {s.passRate}% from {s.entries} entries in {s.assessments} assessment(s).</span>
            <span>Grades: {Object.entries(s.gradeDistribution).map(([g, n]) => `${g} ${n}`).join(', ')}</span>
            <span>Subject averages: {s.subjectAverages.map((x) => `${x.subject} ${x.average}%`).join(', ')}</span>
            <span>Top: {s.top.map((x) => `${x.name} ${x.percent}%`).join(', ')}</span><span>Needs support: {s.bottom.map((x) => `${x.name} ${x.percent}%`).join(', ')}</span></>}</section>); })}
      {stats.data && <p className="muted">{stats.data.basis}</p>}
    </>
  );
}
