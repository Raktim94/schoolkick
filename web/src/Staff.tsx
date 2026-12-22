import { ProfileHistory } from './ProfileHistory';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { Empty, Loading, PageHead, Status, useAction, useApi } from './ui';

const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;
type Req = { id: string; person: string; userId: string; type: string; fromDay: string; toDay: string; days: number; reason: string; state: string; decidedBy: string | null; decisionNote: string | null };
const STATE: Record<string, string> = { requested: 'Waiting', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };

/** Leave for everyone; HR also decides requests. */
export function LeaveScreen({ hr }: { hr: boolean }) {
  const types = useApi<{ types: { id: string; name: string; allowance: number; used: number; remaining: number }[] }>('/leave/types');
  const reqs = useApi<{ requests: Req[] }>('/leave/requests');
  const act = useAction();
  const reload = () => { types.reload(); reqs.reload(); };
  const ask = (e: FormEvent) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { const r = await api<{ days: number }>('POST', '/leave/requests', { typeId: val(e, 'typeId'), fromDay: val(e, 'from'), toDay: val(e, 'to'), reason: val(e, 'reason'), halfDay: (f.elements.namedItem('half') as HTMLInputElement).checked }); f.reset(); reload(); return `Requested ${r.days} day(s).`; }); };
  const decide = (r: Req, decision: 'approved' | 'rejected') => act.run(async () => { await api('POST', `/leave/requests/${r.id}/decide`, { decision }); reload(); return `${r.person}: ${STATE[decision].toLowerCase()}.`; });
  const addType = (e: FormEvent) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', '/leave/types', { name: val(e, 'name'), annualDays: Number(val(e, 'days')) }); f.reset(); reload(); return 'Leave type added.'; }); };
  return (
    <>
      <PageHead title="Leave" sub="Request leave, see your balance, and (for HR) decide requests. Nobody decides their own." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {types.loading && !types.data ? <Loading /> : !types.data?.types.length ? <Empty title="No leave types yet" hint={hr ? 'Add one below.' : 'Ask HR to set up leave types.'} /> : <>
        <ul className="cards">{types.data.types.map((t) => <li key={t.id} className="card static"><b>{t.name}</b><span>{t.remaining} of {t.allowance} days left this year</span></li>)}</ul>
        <form className="row" onSubmit={ask}>
          <label>Type<select name="typeId" required>{types.data.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label>From<input name="from" type="date" required /></label><label>To<input name="to" type="date" required /></label>
          <label className="check"><input name="half" type="checkbox" /> Half day</label><label>Reason<input name="reason" required minLength={3} maxLength={300} /></label><button className="btn" disabled={act.busy}>Request leave</button></form></>}
      {hr && <form className="row" onSubmit={addType}><label>New leave type<input name="name" required maxLength={60} placeholder="Casual" /></label><label>Days a year<input name="days" type="number" min="0" max="366" required /></label><button className="btn secondary">Add type</button></form>}
      {reqs.data?.requests.length ? <table className="table"><thead><tr><th>Who</th><th>Type</th><th>Dates</th><th>Days</th><th>Reason</th><th>State</th><th /></tr></thead><tbody>{reqs.data.requests.map((r) => (
        <tr key={r.id}><td>{r.person}</td><td>{r.type}</td><td>{r.fromDay} to {r.toDay}</td><td>{r.days}</td><td>{r.reason}</td><td>{STATE[r.state]}{r.decidedBy ? ` by ${r.decidedBy}` : ''}</td>
          <td>{r.state === 'requested' && hr && <><button className="btn secondary" disabled={act.busy} onClick={() => decide(r, 'approved')}>Approve</button> <button className="btn secondary" disabled={act.busy} onClick={() => decide(r, 'rejected')}>Reject</button></>}
            {['requested', 'approved'].includes(r.state) && <button className="link" onClick={() => act.run(async () => { await api('POST', `/leave/requests/${r.id}/cancel`); reload(); return 'Cancelled.'; }).then(() => undefined)}>Cancel mine</button>}</td></tr>))}</tbody></table> : <Empty title="No leave requests" />}
    </>
  );
}

/** HR: staff records, daily staff attendance and duty roster. */
export function StaffScreen() {
  const staff = useApi<{ staff: { id: string; name: string; email: string; roles: string[]; employeeNo: string | null; designation: string | null; department: string | null; phone: string | null; joinedOn: string | null }[] }>('/staff');
  const [day, setDay] = useState(() => new Intl.DateTimeFormat('en-CA').format(new Date()));
  const att = useApi<{ day: string; staff: { userId: string; name: string; status: string | null; onApprovedLeave: boolean }[] }>(`/staff/attendance?day=${day}`);
  const duty = useApi<{ duties: { id: string; person: string; day: string; startsAt: string; endsAt: string; duty: string }[] }>(`/duty-roster?from=${day}&to=${day}`);
  const [marks, setMarks] = useState<Record<string, string>>({});
  const act = useAction();
  const saveProfile = (id: string) => (e: FormEvent) => { e.preventDefault(); act.run(async () => { await api('PUT', `/staff/${id}/profile`, { employeeNo: val(e, 'no') || undefined, designation: val(e, 'des') || undefined, department: val(e, 'dep') || undefined, phone: val(e, 'phone') || undefined, joinedOn: val(e, 'joined') || undefined }); staff.reload(); return 'Saved.'; }); };
  const saveAtt = () => act.run(async () => { const r = await api<{ saved: number }>('PUT', '/staff/attendance', { day, marks: Object.entries(marks).map(([userId, status]) => ({ userId, status })) }); setMarks({}); att.reload(); return `Saved ${r.saved} change(s).`; });
  const addDuty = (e: FormEvent) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', '/duty-roster', { userId: val(e, 'user'), day, startsAt: val(e, 'from'), endsAt: val(e, 'to'), duty: val(e, 'duty') }); f.reset(); duty.reload(); return 'Duty assigned.'; }); };
  return (
    <>
      <PageHead title="Staff" sub="Records, daily attendance and duty roster."><label>Day<input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></label></PageHead>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <h2>Attendance on {day}</h2>
      {att.loading && !att.data ? <Loading /> : <><ul className="marks-list">{att.data?.staff.map((s) => (
        <li key={s.userId} className="card static"><b>{s.name}</b>{s.onApprovedLeave && <span className="muted"> on approved leave</span>}
          <label>Status<select value={marks[s.userId] ?? s.status ?? ''} onChange={(e) => setMarks({ ...marks, [s.userId]: e.target.value })}><option value="" disabled>Not marked</option><option value="present">Present</option><option value="half_day">Half day</option><option value="leave">On leave</option><option value="absent">Absent</option></select></label></li>))}</ul>
        <button className="btn" disabled={!Object.keys(marks).length || act.busy} onClick={saveAtt}>Save attendance</button></>}
      <h2>Duty roster</h2>
      <form className="row" onSubmit={addDuty}><label>Who<select name="user" required defaultValue=""><option value="" disabled>Choose…</option>{staff.data?.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>From<input name="from" type="time" required /></label><label>To<input name="to" type="time" required /></label><label>Duty<input name="duty" required maxLength={120} placeholder="Main gate" /></label><button className="btn secondary">Assign</button></form>
      {duty.data?.duties.length ? <ul className="plain">{duty.data.duties.map((d) => <li key={d.id}>{d.startsAt} to {d.endsAt}: {d.duty} ({d.person})</li>)}</ul> : <p className="muted">No duties on this day.</p>}
      <h2>Records</h2>
      {staff.data?.staff.map((s) => (
        <details key={s.id} className="import"><summary>{s.name} <span className="muted">{s.designation ?? s.roles.join(', ')}</span></summary>
          <form className="row" key={JSON.stringify(s)} onSubmit={saveProfile(s.id)}><label>Employee no.<input name="no" defaultValue={s.employeeNo ?? ''} maxLength={40} /></label><label>Designation<input name="des" defaultValue={s.designation ?? ''} maxLength={80} /></label><label>Department<input name="dep" defaultValue={s.department ?? ''} maxLength={80} /></label><label>Phone<input name="phone" type="tel" defaultValue={s.phone ?? ''} /></label><label>Joined<input name="joined" type="date" defaultValue={s.joinedOn ?? ''} /></label><button className="btn secondary">Save</button></form><ProfileHistory base={`/staff/${s.id}`} onRestored={staff.reload} /></details>))}
    </>
  );
}
