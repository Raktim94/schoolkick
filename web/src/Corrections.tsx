// Screens for everyday corrections: fix a person, a learner or a class, and record that someone has left.
import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { confirmDialog, promptDialog } from './dialogs';
import { t } from './i18n';
import { Status, useAction, useApi } from './ui';

const field = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;
export type Person = { id: string; name: string; email: string; roles: string[]; active: boolean };
const ROLE_NAMES: [string, string][] = [['owner', 'Administrator'], ['registrar', 'Registrar'], ['teacher', 'Teacher'], ['finance', 'Finance'], ['guardian', 'Parent or guardian']];

export function PersonEditor({ person, done }: { person: Person; done: (changed: boolean) => void }) {
  const act = useAction();
  const save = (e: FormEvent) => {
    e.preventDefault();
    const f = e.currentTarget as HTMLFormElement, roles = [...f.querySelectorAll<HTMLInputElement>('input[name="role"]:checked')].map((i) => i.value);
    const name = field(e, 'name'), email = field(e, 'email');
    act.run(async () => {
      if (!roles.length) throw new Error(t('Choose at least one role.'));
      await api('POST', `/users/${person.id}/update`, { name, email, roles }); done(true);
    });
  };
  const reset = async () => {
    const pw = await promptDialog('Set a temporary password. They are signed out everywhere.', 'Temporary password (10+ characters)', 'Set password');
    if (pw) act.run(async () => { await api('POST', `/users/${person.id}/password`, { password: pw }); return t('Password set. Share it privately.'); });
  };
  const toggle = async () => {
    if (person.active && !(await confirmDialog('Switch off this account? They are signed out at once and cannot sign in. Their records are kept.', 'Switch off', true))) return;
    act.run(async () => { await api('POST', `/users/${person.id}/active`, { active: !person.active }); done(true); });
  };
  return (
    <form className="edit-panel" onSubmit={save} aria-label={t('Edit person')}>
      <div className="row">
        <label>{t('Name')}<input name="name" required minLength={2} maxLength={120} defaultValue={person.name} autoFocus /></label>
        <label>{t('Email')}<input name="email" type="email" required defaultValue={person.email} /></label>
      </div>
      <fieldset className="checks"><legend>{t('Roles')}</legend>
        {ROLE_NAMES.map(([v, label]) => <label key={v}><input type="checkbox" name="role" value={v} defaultChecked={person.roles.includes(v)} />{t(label)}</label>)}
      </fieldset>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <div className="row tight">
        <button className="btn" disabled={act.busy}>{t('Save changes')}</button>
        <button type="button" className="btn secondary" onClick={() => done(false)}>{t('Close')}</button>
        <button type="button" className="btn secondary" disabled={act.busy} onClick={reset}>{t('Set temporary password')}</button>
        <button type="button" className="btn secondary" disabled={act.busy} onClick={toggle}>{person.active ? t('Switch off account') : t('Switch on account')}</button>
      </div>
    </form>
  );
}

type Members = { teachers: { id: string; name: string }[]; learners: { id: string; name: string }[] };
/** Who is in a class, with a way to take each out, and rename or delete the class itself. */
export function ClassMembers({ id, name, onChange }: { id: string; name: string; onChange: () => void }) {
  const m = useApi<Members>(`/classes/${id}/members`);
  const act = useAction();
  const post = (path: string, body: object, ok: string) => act.run(async () => { await api('POST', `/classes/${id}/${path}`, body); m.reload(); onChange(); return t(ok); });
  const rename = async () => { const v = await promptDialog('Rename this class', 'Class name'); if (v) post('rename', { name: v }, 'Class renamed.'); };
  const remove = async () => { if (await confirmDialog('Delete this class?', 'Delete', true)) post('delete', {}, 'Class deleted.'); };
  return (
    <>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {!!m.data?.teachers.length && <ul className="members" aria-label={t('Teachers')}>{m.data.teachers.map((u) => (
        <li key={u.id}><span>{u.name} <span className="muted">· {t('Teacher')}</span></span>
          <button type="button" className="link" aria-label={`${t('Remove')} ${u.name}`} disabled={act.busy} onClick={() => post('teachers/remove', { userId: u.id }, 'Removed from the class.')}>{t('Remove')}</button></li>))}</ul>}
      {!!m.data?.learners.length && <ul className="members" aria-label={t('Learners')}>{m.data.learners.map((l) => (
        <li key={l.id}><span>{l.name}</span>
          <button type="button" className="link" aria-label={`${t('Remove')} ${l.name}`} disabled={act.busy} onClick={() => post('enrollments/remove', { learnerId: l.id }, 'Removed from the class.')}>{t('Remove')}</button></li>))}</ul>}
      <p className="row tight">
        <button type="button" className="btn secondary sm" aria-label={`${t('Rename class')} ${name}`} onClick={rename}>{t('Rename class')}</button>
        <button type="button" className="btn secondary sm" aria-label={`${t('Delete class')} ${name}`} onClick={remove}>{t('Delete class')}</button>
      </p>
    </>
  );
}

type Left = { id: string; name: string; external_id: string | null; leftOn: string; reason: string };
export function LeftLearners({ link }: { link: (l: Left) => React.ReactNode }) {
  const d = useApi<{ learners: Left[] }>('/learners/left');
  if (!d.data?.learners.length) return null;
  return (
    <details className="import"><summary>{t('Learners who have left')} ({d.data.learners.length})</summary>
      <ul className="plain">{d.data.learners.map((l) => <li key={l.id}>{link(l)} <span className="muted">· {l.leftOn} · {l.reason}</span></li>)}</ul>
    </details>
  );
}

type Leaving = { classes: string[]; due: { currency: string; dueMinor: number }[]; booksOut: number };
/** Name and student ID, leaving and coming back. Shown to the office on the learner's page. */
export function LearnerRecord({ id, name, studentId, left, classes, reload, owed }: {
  id: string; name: string; studentId: string | null; left: boolean; classes: { id: string; name: string }[]; reload: () => void; owed: (due: Leaving['due']) => string;
}) {
  const act = useAction();
  const [note, setNote] = useState('');
  const all = useApi<{ classes: { id: string; name: string }[] }>(left ? '/classes' : null);
  const save = (e: FormEvent) => { e.preventDefault(); const body = { name: field(e, 'name'), externalId: field(e, 'ext') }; act.run(async () => { await api('POST', `/learners/${id}/update`, body); reload(); return t('Saved.'); }); };
  const leave = async () => {
    const reason = await promptDialog('Record that this learner has left? They come off class registers and new fee runs. History and unpaid fees are kept.', 'Reason for leaving', 'Record as left');
    if (!reason) return;
    act.run(async () => {
      const r = await api<Leaving>('POST', `/learners/${id}/leave`, { reason });
      setNote([r.due.length ? `${t('Still to collect:')} ${owed(r.due)}.` : '', r.booksOut ? `${t('Library books not returned:')} ${r.booksOut}.` : ''].filter(Boolean).join(' '));
      reload(); return t('Recorded as left.');
    });
  };
  const back = (e: FormEvent) => { e.preventDefault(); const classId = field(e, 'class') || undefined; act.run(async () => { await api('POST', `/learners/${id}/return`, { classId }); setNote(''); reload(); return t('Re-admitted.'); }); };
  return (
    <>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {note && <Status kind="info">{note}</Status>}
      {left && (
        <form className="row quick-add" onSubmit={back}>
          <p><b>{t('This learner has left.')}</b></p>
          <label>{t('Class (optional)')}<select name="class" defaultValue=""><option value="">{t('No class yet')}</option>{all.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <button className="btn" disabled={act.busy}>{t('Re-admit')}</button>
        </form>
      )}
      <details className="import"><summary>{t('Name, student ID and leaving')}</summary>
        <form className="row" key={`${name}|${studentId}`} onSubmit={save}>
          <label>{t('Name')}<input name="name" required minLength={2} maxLength={120} defaultValue={name} /></label>
          <label>{t('Student ID')}<input name="ext" maxLength={64} defaultValue={studentId ?? ''} /></label>
          <button className="btn secondary" disabled={act.busy}>{t('Save changes')}</button>
        </form>
        {!left && <p><span className="muted">{classes.map((c) => c.name).join(', ')}</span> <button type="button" className="btn secondary sm" disabled={act.busy} onClick={leave}>{t('Record as left')}</button></p>}
      </details>
    </>
  );
}

/** A learner picker that stays usable with hundreds of names: type part of a name or ID to narrow the list. */
export function LearnerSelect({ name, learners, label }: { name: string; label: string; learners: { id: string; name: string; external_id?: string | null }[] }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const shown = needle ? learners.filter((l) => `${l.name} ${l.external_id ?? ''}`.toLowerCase().includes(needle)) : learners;
  return (
    <div className="pick">
      {learners.length > 15 && <label>{t('Find learner')}<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Name or student ID')} autoComplete="off" /></label>}
      <label>{label}<select name={name} required defaultValue="" key={needle}>
        <option value="" disabled>{needle && !shown.length ? t('No match') : t('Choose…')}</option>
        {shown.map((l) => <option key={l.id} value={l.id}>{l.name}{l.external_id ? ` (${l.external_id})` : ''}</option>)}
      </select></label>
    </div>
  );
}

export type EditField = { name: string; label: string; value: string | null; type?: 'date' | 'email' | 'url' | 'textarea'; required?: boolean; max?: number };
/** "Edit" on a card: the same small form and messages for homework, draft notices, events and applications. */
export function EditBox({ title, fields, path, done, remove }: { title: string; fields: EditField[]; path: string; done: () => void; remove?: { path: string; ask: string } }) {
  const act = useAction();
  const [open, setOpen] = useState(false);
  const save = (e: FormEvent) => {
    e.preventDefault();
    const body = Object.fromEntries(fields.map((f) => [f.name, field(e, f.name) || undefined]));
    act.run(async () => { await api('POST', path, body); setOpen(false); done(); return t('Saved.'); });
  };
  const drop = async () => { if (remove && (await confirmDialog(remove.ask, 'Delete', true))) act.run(async () => { await api('POST', remove.path); done(); }); };
  return (
    <>
      <p className="row tight">
        <button type="button" className="btn secondary sm" aria-expanded={open} aria-label={`${t('Edit')} ${title}`} onClick={() => setOpen((v) => !v)}>{t('Edit')}</button>
        {remove && <button type="button" className="btn secondary sm" aria-label={`${t('Delete')} ${title}`} disabled={act.busy} onClick={drop}>{t('Delete')}</button>}
      </p>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {open && (
        <form className="row" onSubmit={save} aria-label={`${t('Edit')} ${title}`}>
          {fields.map((f) => (
            <label key={f.name}>{t(f.label)}{f.type === 'textarea'
              ? <textarea name={f.name} rows={3} required={f.required} maxLength={f.max} defaultValue={f.value ?? ''} />
              : <input name={f.name} type={f.type ?? 'text'} required={f.required} maxLength={f.max} defaultValue={f.value ?? ''} />}</label>
          ))}
          <button className="btn" disabled={act.busy}>{t('Save changes')}</button>
        </form>
      )}
    </>
  );
}
