import { t } from './i18n';
import type { FormEvent } from 'react';
import { api } from './api';
import { money } from './money';
import { LearnerRecord } from './Corrections';
import { confirmDialog } from './dialogs';
import { IndiaDetails } from './India';
import { ProfileHistory } from './ProfileHistory';
import { Link } from './router';
import { Empty, fmtTime, Loading, PageHead, Status, useAction, useApi } from './ui';

type L360 = {
  learner: { id: string; name: string; studentId: string | null; archived: boolean };
  profile: { dob: string | null; gender: string | null; address: string | null; previousSchool: string | null; medicalAlert: string | null } | null;
  classes: { id: string; name: string; year: string | null }[];
  attendance: Record<string, number>;
  guardians: { userId: string; name: string; email: string }[];
  reportCards: { id: string; version: number; issuedAt: string }[];
  fees?: { currency: string; billedMinor: number; paidMinor: number; dueMinor: number }[];
  notes: { id: number; category: string; body: string; at: string; actor: string }[];
};
const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;

/** Everything about one learner on a page. Teachers see their own learners without fees. */
export function Learner360({ id, staff }: { id: string; staff: boolean }) {
  const d = useApi<L360>(`/learners/${id}/360`);
  const act = useAction();
  if (d.loading && !d.data) return <Loading />;
  if (!d.data) return <Status kind="error">{d.error ?? 'Not found.'}</Status>;
  const { learner: l, profile: p, attendance: a } = d.data;
  const marked = (a.present ?? 0) + (a.late ?? 0) + (a.absent ?? 0) + (a.excused ?? 0);
  const saveProfile = (e: FormEvent) => { e.preventDefault(); act.run(async () => { await api('PUT', `/learners/${id}/profile`, { dob: val(e, 'dob') || undefined, gender: val(e, 'gender') || undefined, address: val(e, 'address') || undefined, previousSchool: val(e, 'prev') || undefined, medicalAlert: val(e, 'alert') || undefined }); d.reload(); return 'Profile saved.'; }); };
  const addNote = (e: FormEvent) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', `/learners/${id}/notes`, { category: val(e, 'category'), body: val(e, 'body') }); f.reset(); d.reload(); return 'Note added. Notes are never shown to families.'; }); };
  return (
    <>
      <PageHead title={l.name} sub={`${l.studentId ? `Student ID ${l.studentId}. ` : ''}${d.data.classes.map((c) => c.name).join(', ') || 'Not in a class'}`}><Link className="btn secondary" to={staff ? '/learners' : '/'}>Back</Link></PageHead>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {p?.medicalAlert && <Status kind="error">Medical alert: {p.medicalAlert}</Status>}
      {staff && <LearnerRecord id={id} name={l.name} studentId={l.studentId} left={l.archived} classes={d.data.classes} reload={d.reload} owed={(due) => due.map((x) => money(x.dueMinor, x.currency)).join(', ')} />}
      <ul className="cards">
        <li className="card static"><b>Attendance, last 30 days</b><span>{marked ? `${a.present ?? 0} present, ${a.late ?? 0} late, ${a.absent ?? 0} absent, ${a.excused ?? 0} excused` : 'No attendance recorded'}</span></li>
        {d.data.fees && <li className="card static"><b>Fees</b>{d.data.fees.length ? d.data.fees.map((f) => <span key={f.currency}>Billed {money(f.billedMinor, f.currency)}, paid {money(f.paidMinor, f.currency)}, due {money(f.dueMinor, f.currency)}</span>) : <span>No invoices</span>}</li>}
        <li className="card static"><b>Guardians</b>{d.data.guardians.length ? d.data.guardians.map((g) => <span key={g.email}>{g.name} <span className="muted">{g.email}</span></span>) : <span>None linked</span>}{staff && <Link className="link" to="/household">Manage household</Link>}</li>
        <li className="card static"><b>Report cards</b>{d.data.reportCards.length ? d.data.reportCards.map((r) => <span key={r.id}>Version {r.version}, issued {fmtTime(r.issuedAt)}</span>) : <span>None issued</span>}</li>
      </ul>
      <h2>Profile</h2>
      {staff ? (
        <form className="row" key={JSON.stringify(p)} onSubmit={saveProfile}>
          <label>Date of birth<input name="dob" type="date" defaultValue={p?.dob ?? ''} /></label>
          <label>Gender<select name="gender" defaultValue={p?.gender ?? ''}><option value="">Not recorded</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option><option value="undisclosed">Prefer not to say</option></select></label>
          <label>Address<input name="address" maxLength={300} defaultValue={p?.address ?? ''} /></label>
          <label>Previous school<input name="prev" maxLength={150} defaultValue={p?.previousSchool ?? ''} /></label>
          <label>Medical alert (short)<input name="alert" maxLength={200} defaultValue={p?.medicalAlert ?? ''} /></label>
          <button className="btn secondary" disabled={act.busy}>Save profile</button>
        </form>
      ) : <p>{p ? `Born ${p.dob ?? 'not recorded'}. ${p.previousSchool ? `Previous school: ${p.previousSchool}.` : ''}` : 'No profile details recorded.'}</p>}
      {staff && <details className="import"><summary>Learner sign-in</summary>
        <p className="muted">Under 13, or with no date of birth recorded, a linked guardian must consent first. A parent can switch the sign-in off at any time. Learners never see fees.</p>
        <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', `/learners/${id}/portal-account`, { email: val(e, 'email'), password: val(e, 'pw'), guardianConsentUserId: val(e, 'consent') || undefined }); f.reset(); return 'Sign-in created. Share the password in person, not by email.'; }); }}>
          <label>Email<input name="email" type="email" required /></label><label>Password (10+ characters)<input name="pw" type="password" minLength={10} required autoComplete="new-password" /></label>
          <label>Consenting guardian<select name="consent" defaultValue=""><option value="">Not needed (13 or over)</option>{d.data.guardians.map((g) => <option key={g.userId} value={g.userId}>{g.name}</option>)}</select></label><button className="btn secondary" disabled={act.busy}>Create sign-in</button></form>
        <button className="link" onClick={async () => { if (await confirmDialog('Switch off this learner’s sign-in?', 'Switch off', true)) act.run(async () => { await api('POST', `/learners/${id}/portal-revoke`); return 'Switched off.'; }); }}>Switch off sign-in</button></details>}
      {staff && <><ProfileHistory base={`/learners/${id}`} onRestored={d.reload} /><IndiaDetails id={id} /></>}
      <p><Link className="btn secondary" to={`/learners/${id}/progress`}>{t('Progress card')}</Link></p>
      <h2>Staff notes</h2>
      <form className="row" onSubmit={addNote}>
        <label>Category<select name="category"><option value="academic">Academic</option><option value="pastoral">Pastoral</option><option value="attendance">Attendance</option><option value="family">Family</option><option value="other">Other</option></select></label>
        <label>Note<input name="body" required maxLength={2000} /></label><button className="btn" disabled={act.busy}>Add note</button>
      </form>
      {!d.data.notes.length ? <Empty title="No notes yet" hint="Notes cannot be edited or deleted. Add a new note to correct one." /> : <ul className="plain">{d.data.notes.map((n) => <li key={n.id} className="card static"><span className="muted">{fmtTime(n.at)} · {n.actor} · {n.category}</span><span>{n.body}</span></li>)}</ul>}
    </>
  );
}
