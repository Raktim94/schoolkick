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
  profile: { dob: string | null; gender: string | null; address: string | null; previousSchool: string | null; medicalAlert: string | null; updatedAt: string } | null;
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
  if (!d.data) return <Status kind="error">{d.error ?? t('Not found.')}</Status>;
  const { learner: l, profile: p, attendance: a } = d.data;
  const marked = (a.present ?? 0) + (a.late ?? 0) + (a.absent ?? 0) + (a.excused ?? 0);
  const saveProfile = (e: FormEvent) => { e.preventDefault(); act.run(async () => { await api('PUT', `/learners/${id}/profile`, { dob: val(e, 'dob') || undefined, gender: val(e, 'gender') || undefined, address: val(e, 'address') || undefined, previousSchool: val(e, 'prev') || undefined, medicalAlert: val(e, 'alert') || undefined, expectedUpdatedAt: p?.updatedAt ?? null }); d.reload(); return t('Profile saved.'); }); };
  const addNote = (e: FormEvent) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', `/learners/${id}/notes`, { category: val(e, 'category'), body: val(e, 'body') }); f.reset(); d.reload(); return t('Note added. Notes are never shown to families.'); }); };
  return (
    <>
      <PageHead title={l.name} sub={`${l.studentId ? `Student ID ${l.studentId}. ` : ''}${d.data.classes.map((c) => c.name).join(', ') || 'Not in a class'}`}><Link className="btn secondary" to={staff ? '/learners' : '/'}>{t('Back')}</Link></PageHead>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {p?.medicalAlert && <Status kind="error">{t('Medical alert: {medicalAlert}', { medicalAlert: p.medicalAlert })}</Status>}
      {staff && <LearnerRecord id={id} name={l.name} studentId={l.studentId} left={l.archived} classes={d.data.classes} reload={d.reload} owed={(due) => due.map((x) => money(x.dueMinor, x.currency)).join(', ')} />}
      <ul className="cards">
        <li className="card static"><b>{t('Attendance, last 30 days')}</b><span>{marked ? t('{present} present, {late} late, {absent} absent, {excused} excused.', { present: a.present ?? 0, late: a.late ?? 0, absent: a.absent ?? 0, excused: a.excused ?? 0 }) : t('No attendance recorded')}</span></li>
        {d.data.fees && <li className="card static"><b>{t('Fees')}</b>{d.data.fees.length ? d.data.fees.map((f) => <span key={f.currency}>{t('Billed {amount}, paid {amount2}, due {amount3}', { amount: money(f.billedMinor, f.currency), amount2: money(f.paidMinor, f.currency), amount3: money(f.dueMinor, f.currency) })}</span>) : <span>{t('No invoices')}</span>}</li>}
        <li className="card static"><b>{t('Guardians')}</b>{d.data.guardians.length ? d.data.guardians.map((g) => <span key={g.email}>{g.name} <span className="muted">{g.email}</span></span>) : <span>{t('None linked')}</span>}{staff && <Link className="link" to="/household">{t('Manage household')}</Link>}</li>
        <li className="card static"><b>{t('Report cards')}</b>{d.data.reportCards.length ? d.data.reportCards.map((r) => <span key={r.id}>{t('Version {version}, issued {date}', { version: r.version, date: fmtTime(r.issuedAt) })}</span>) : <span>{t('None issued')}</span>}</li>
      </ul>
      <h2>{t('Profile')}</h2>
      {staff ? (
        <form className="row" key={JSON.stringify(p)} onSubmit={saveProfile}>
          <label>{t('Date of birth')}<input name="dob" type="date" defaultValue={p?.dob ?? ''} /></label>
          <label>{t('Gender')}<select name="gender" defaultValue={p?.gender ?? ''}><option value="">{t('Not recorded')}</option><option value="female">{t('Female')}</option><option value="male">{t('Male')}</option><option value="other">{t('Other')}</option><option value="undisclosed">{t('Prefer not to say')}</option></select></label>
          <label>{t('Address')}<input name="address" maxLength={300} defaultValue={p?.address ?? ''} /></label>
          <label>{t('Previous school')}<input name="prev" maxLength={150} defaultValue={p?.previousSchool ?? ''} /></label>
          <label>{t('Medical alert (short)')}<input name="alert" maxLength={200} defaultValue={p?.medicalAlert ?? ''} /></label>
          <button className="btn secondary" disabled={act.busy}>{t('Save profile')}</button>
        </form>
      ) : <p>{p ? `${t('Born {date}.', { date: p.dob ?? t('not recorded') })} ${p.previousSchool ? t('Previous school: {school}.', { school: p.previousSchool }) : ''}` : t('No profile details recorded.')}</p>}
      {staff && <details className="import"><summary>{t('Learner sign-in')}</summary>
        <p className="muted">{t('Under 13, or with no date of birth recorded, a linked guardian must consent first. A parent can switch the sign-in off at any time. Learners never see fees.')}</p>
        <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', `/learners/${id}/portal-account`, { email: val(e, 'email'), password: val(e, 'pw'), guardianConsentUserId: val(e, 'consent') || undefined }); f.reset(); return t('Sign-in created. Share the password in person, not by email.'); }); }}>
          <label>{t('Email')}<input name="email" type="email" required /></label><label>{t('Password (10+ characters)')}<input name="pw" type="password" minLength={10} required autoComplete="new-password" /></label>
          <label>{t('Consenting guardian')}<select name="consent" defaultValue=""><option value="">{t('Not needed (13 or over)')}</option>{d.data.guardians.map((g) => <option key={g.userId} value={g.userId}>{g.name}</option>)}</select></label><button className="btn secondary" disabled={act.busy}>{t('Create sign-in')}</button></form>
        <button className="link" onClick={async () => { if (await confirmDialog('Switch off this learner’s sign-in?', 'Switch off', true)) act.run(async () => { await api('POST', `/learners/${id}/portal-revoke`); return t('Switched off.'); }); }}>{t('Switch off sign-in')}</button></details>}
      {staff && <><ProfileHistory base={`/learners/${id}`} onRestored={d.reload} /><IndiaDetails id={id} /></>}
      <p><Link className="btn secondary" to={`/learners/${id}/progress`}>{t('Progress card')}</Link></p>
      <h2>{t('Staff notes')}</h2>
      <form className="row" onSubmit={addNote}>
        <label>{t('Category')}<select name="category"><option value="academic">{t('Academic')}</option><option value="pastoral">{t('Pastoral')}</option><option value="attendance">{t('Attendance')}</option><option value="family">{t('Family')}</option><option value="other">{t('Other')}</option></select></label>
        <label>{t('Note')}<input name="body" required maxLength={2000} /></label><button className="btn" disabled={act.busy}>{t('Add note')}</button>
      </form>
      {!d.data.notes.length ? <Empty title={t('No notes yet')} hint={t('Notes cannot be edited or deleted. Add a new note to correct one.')} /> : <ul className="plain">{d.data.notes.map((n) => <li key={n.id} className="card static"><span className="muted">{fmtTime(n.at)} · {n.actor} · {n.category}</span><span>{n.body}</span></li>)}</ul>}
    </>
  );
}
