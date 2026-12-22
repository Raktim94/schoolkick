import { MessagingForm } from './Messaging';
import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import type { Me } from './api';
import { Link } from './router';
import { ClassMembers, LearnerSelect, LeftLearners, PersonEditor } from './Corrections';
import type { Person } from './Corrections';
import { pl, t } from './i18n';
import { Empty, fmtTime, Loading, Meter, PageHead, Status, useAction, useApi } from './ui';

const Field = ({ label, ...p }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) => <label>{label}<input {...p} /></label>;
const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;

export function Classes() {
  const classes = useApi<{ classes: { id: string; name: string; learners: number; markedToday: number; teachers: string[]; year: string | null }[] }>('/classes');
  const users = useApi<{ users: { id: string; name: string; email: string; roles: string[] }[] }>('/users');
  const learners = useApi<{ learners: { id: string; name: string }[] }>('/learners');
  const act = useAction();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState('');
  const none = !classes.loading && !classes.data?.classes.length;
  const create = (e: FormEvent) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', '/classes', { name: val(e, 'name') }); f.reset(); classes.reload(); setAdding(false); return t('Class created.'); }); };
  const link = (e: FormEvent, id: string, path: 'teachers' | 'enrollments', field: 'userId' | 'learnerId') => {
    e.preventDefault(); const f = e.currentTarget as HTMLFormElement;
    act.run(async () => { await api('POST', `/classes/${id}/${path}`, { [field]: val(e, 'pick') }); f.reset(); classes.reload(); return path === 'teachers' ? t('Teacher assigned.') : t('Learner enrolled.'); });
  };
  const teachers = users.data?.users.filter((u) => u.roles.includes('teacher')) ?? [];
  return (
    <>
      <PageHead title="Classes" sub="Create classes, assign teachers and enrol learners.">
        <button className="btn" aria-expanded={adding || none} onClick={() => setAdding((v) => !v)}>{t('New class')}</button>
      </PageHead>
      {(adding || none) && (
        <form className="row quick-add" onSubmit={create}>
          <label>{t('Class name')}<input name="name" required maxLength={120} autoFocus={adding} placeholder={t('Class 6A')} autoComplete="off" /></label>
          <button className="btn" disabled={act.busy}>{t('Create class')}</button>
          {adding && <button type="button" className="btn secondary" onClick={() => setAdding(false)}>{t('Cancel')}</button>}
        </form>
      )}
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {classes.loading ? <Loading /> : none ? <Empty title={t('No classes yet')} hint={t('Create a class, then assign a teacher and enrol learners.')} /> : (
        <ul className="cards wide">
          {classes.data!.classes.map((c) => {
            const done = c.learners > 0 && c.markedToday >= c.learners;
            return (
              <li key={c.id} className="card static class-card">
                <div className="class-top"><Link className="class-name" to={`/classes/${c.id}`}>{c.name}</Link>
                  <Link className={done ? 'btn secondary sm' : 'btn sm'} to={`/classes/${c.id}`}>{done ? t('View attendance') : c.learners ? t('Take attendance') : t('Open')}</Link></div>
                <span className="muted">{new Set(classes.data!.classes.map((x) => x.year)).size > 1 && c.year ? `${c.year} · ` : ''}{t('{learners} learner', { learners: c.learners })}{c.learners === 1 ? '' : 's'} · {c.teachers.join(', ') || t('No teacher yet')}</span>
                {c.learners > 0 && <><Meter value={c.markedToday} max={c.learners} label={t('{name} attendance today', { name: c.name })} /><small className="muted">{done ? t('Attendance done today') : t('{markedToday} of {learners} marked today', { markedToday: c.markedToday, learners: c.learners })}</small></>}
                <details className="manage" onToggle={(e) => { if (e.currentTarget.open) setOpen(c.id); }}><summary>{t('Teachers and learners')}</summary>
                  <form className="row" onSubmit={(e) => link(e, c.id, 'teachers', 'userId')}>
                    <label>{t('Assign teacher')}<select name="pick" required defaultValue=""><option value="" disabled>{t('Choose…')}</option>{teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
                    <button className="btn secondary">{t('Assign')}</button>
                  </form>
                  <form className="row" onSubmit={(e) => link(e, c.id, 'enrollments', 'learnerId')}>
                    <LearnerSelect name="pick" label={t('Enrol learner')} learners={learners.data?.learners ?? []} />
                    <button className="btn secondary">{t('Enrol')}</button>
                  </form>
                  {open === c.id && <ClassMembers key={`${c.id}:${c.learners}:${c.teachers.length}`} id={c.id} name={c.name} onChange={classes.reload} />}
                </details>
              </li>);
          })}
        </ul>
      )}
    </>
  );
}

export function Learners() {
  const { data, loading, reload } = useApi<{ learners: { id: string; name: string; external_id: string | null; guardians: string[] }[] }>('/learners');
  const classes = useApi<{ classes: { id: string; name: string }[] }>('/classes');
  const act = useAction();
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);
  const none = !loading && !data?.learners.length;
  // One student with their class and parent goes through the same checked import as a whole spreadsheet, so a missing parent account is created and nothing is half-saved.
  const add = (e: FormEvent) => {
    e.preventDefault(); const f = e.currentTarget as HTMLFormElement;
    const qt = (v: string) => `"${v.replace(/"/g, '""')}"`;
    act.run(async () => {
      const csv = `name,external_id,class,guardian_name,guardian_email\n${[val(e, 'name'), val(e, 'ext'), val(e, 'class'), '', val(e, 'parent')].map(qt).join(',')}`;
      const pre = await api<{ batchId: string; canApply: boolean; issues: { field: string; message: string }[] }>('POST', '/imports/preview?kind=learners', csv, 'text/csv');
      if (!pre.canApply) throw new Error(pre.issues.map((i) => i.message).join('. '));
      await api('POST', `/imports/${pre.batchId}/apply`);
      f.reset(); setAdding(true); reload(); classes.reload(); nameRef.current?.focus(); return t('Learner added. The form is ready for the next one.');
    });
  };
  const needle = q.trim().toLowerCase();
  const shown = (data?.learners ?? []).filter((l) => !needle || `${l.name} ${l.external_id ?? ''} ${l.guardians.join(' ')}`.toLowerCase().includes(needle));
  return (
    <>
      <PageHead title="Learners" sub="Add learners one at a time or import a CSV.">
        <button className="btn" aria-expanded={adding || none} onClick={() => setAdding((v) => !v)}>{t('Add learner')}</button>
        <Link className="btn secondary" to="/imports">{t('Import CSV')}</Link>
      </PageHead>
      {(adding || none) && (
        <form className="row quick-add" onSubmit={add}>
          <label>{t('Name')}<input ref={nameRef} name="name" required maxLength={120} autoFocus={adding} autoComplete="off" /></label>
          <Field label={t('Student ID (optional)')} name="ext" maxLength={64} />
          <label>{t('Class (optional)')}<input name="class" list="class-names" maxLength={120} autoComplete="off" /><datalist id="class-names">{classes.data?.classes.map((c) => <option key={c.id} value={c.name} />)}</datalist></label>
          <Field label={t('Parent’s email (optional)')} name="parent" type="email" maxLength={200} />
          <button className="btn" disabled={act.busy}>{t('Save learner')}</button>
          {adding && <button type="button" className="btn secondary" onClick={() => setAdding(false)}>{t('Done')}</button>}
        </form>
      )}
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {loading ? <Loading /> : none ? <Empty title={t('No learners yet')} hint={t('Add the first one above, or import a spreadsheet.')} /> : (
        <>
          <div className="list-tools"><label className="sr" htmlFor="lq">{t('Search learners')}</label>
            <input id="lq" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search learners')} autoComplete="off" />
            <span className="muted" role="status">{needle ? t('{n} of {n2}', { n: shown.length, n2: data!.learners.length }) : pl('{n} learner', '{n} learners', data!.learners.length)}</span></div>
          {!shown.length ? <p className="muted">{t('No learner matches “{q}”.', { q })}</p> : (
            <ul className="people-list">{shown.map((l) => (
              <li key={l.id}><Link to={`/learners/${l.id}`}><span className="avatar" aria-hidden="true">{l.name.trim().charAt(0).toUpperCase()}</span>
                <span className="who"><b>{l.name}</b><span className="muted">{[l.external_id, l.guardians.join(', ') || t('No parent linked')].filter(Boolean).join(' · ')}</span></span></Link></li>))}
            </ul>)}
        </>
      )}
      <LeftLearners link={(l) => <Link to={`/learners/${l.id}`}>{l.name}</Link>} />
    </>
  );
}

export function People({ canAdd }: { canAdd: boolean }) {
  const { data, loading, reload } = useApi<{ users: Person[] }>('/users');
  const learners = useApi<{ learners: { id: string; name: string }[] }>('/learners');
  const act = useAction();
  const [editing, setEditing] = useState('');
  const [panel, setPanel] = useState<'add' | 'link' | 'phone' | null>(null);
  const [family, setFamily] = useState('');
  const [q, setQ] = useState('');
  const add = (e: FormEvent) => {
    e.preventDefault();
    const f = e.currentTarget as HTMLFormElement;
    act.run(async () => { await api('POST', '/users', { name: val(e, 'name'), email: val(e, 'email'), password: val(e, 'pw'), roles: [val(e, 'role')] }); f.reset(); reload(); setPanel(null); return t('Account created. Share the temporary password privately.'); });
  };
  const link = (e: FormEvent) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', `/learners/${val(e, 'learner')}/guardians`, { email: val(e, 'gemail') }); f.reset(); setPanel(null); return t('Guardian linked to learner.'); }); };
  const toggle = (k: 'add' | 'link' | 'phone') => setPanel((v) => (v === k ? null : k));
  const needle = q.trim().toLowerCase();
  const shown = (data?.users ?? []).filter((u) => !needle || `${u.name} ${u.email} ${u.roles.join(' ')}`.toLowerCase().includes(needle));
  const roleName = (r: string) => (r === 'guardian' ? 'Parent' : r === 'owner' ? 'Administrator' : r.charAt(0).toUpperCase() + r.slice(1));
  return (
    <>
      <PageHead title="People" sub="Staff and guardian accounts, and which guardian belongs to which learner.">
        {canAdd && <button className="btn" aria-expanded={panel === 'add'} onClick={() => toggle('add')}>{t('Add person')}</button>}
        <button className="btn secondary" aria-expanded={panel === 'link'} onClick={() => toggle('link')}>{t('Link a parent')}</button>
        <button className="btn secondary" aria-expanded={panel === 'phone'} onClick={() => toggle('phone')}>{t('Phone messages')}</button>
      </PageHead>
      {panel === 'add' && canAdd && (
        <form className="row quick-add" onSubmit={add}>
          <Field label={t('Name')} name="name" required autoFocus /><Field label={t('Email')} name="email" type="email" required />
          <Field label={t('Temporary password (10+ characters)')} name="pw" type="password" minLength={10} required autoComplete="new-password" />
          <label>{t('Role')}<select name="role" defaultValue="teacher"><option value="teacher">{t('Teacher')}</option><option value="guardian">{t('Parent or guardian')}</option><option value="registrar">{t('Registrar')}</option><option value="finance">{t('Finance')}</option></select></label>
          <button className="btn" disabled={act.busy}>{t('Create account')}</button><button type="button" className="btn secondary" onClick={() => setPanel(null)}>{t('Cancel')}</button>
        </form>
      )}
      {panel === 'link' && (
        <form className="row quick-add" onSubmit={link}>
          <LearnerSelect name="learner" label={t('Learner')} learners={learners.data?.learners ?? []} />
          <Field label={t('Parent’s account email')} name="gemail" type="email" required /><button className="btn" disabled={act.busy}>{t('Link parent')}</button><button type="button" className="btn secondary" onClick={() => setPanel(null)}>{t('Cancel')}</button>
        </form>
      )}
      {panel === 'phone' && (
        <div className="quick-add">
          <label>{t('Parent or guardian')}<select value={family} onChange={(e) => setFamily(e.target.value)} autoFocus><option value="">{t('Choose…')}</option>{data?.users.filter((u) => u.roles.includes('guardian')).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
          {family && <MessagingForm key={family} userId={family} />}
        </div>
      )}
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {loading ? <Loading /> : (
        <>
          <div className="list-tools"><label className="sr" htmlFor="pq">{t('Search people')}</label>
            <input id="pq" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search people')} autoComplete="off" />
            <span className="muted" role="status">{needle ? t('{shown} of {total}', { shown: shown.length, total: data?.users.length ?? 0 }) : t('{n} people', { n: data?.users.length ?? 0 })}</span></div>
          {!shown.length ? <p className="muted">{t('No one matches “{q}”.', { q })}</p> : (
            <ul className="people-list">{shown.map((u) => (
              <li key={u.id}><div className="row-item"><span className="avatar" aria-hidden="true">{u.name.trim().charAt(0).toUpperCase()}</span>
                <span className="who"><b>{u.name}</b><span className="muted">{u.email}</span></span>
                <span className="chips">{!u.active && <span className="role-chip">{t('Switched off')}</span>}{u.roles.map((r) => <span key={r} className="role-chip">{roleName(r)}</span>)}</span>
                {canAdd && !u.roles.includes('learner') && <button type="button" className="btn secondary sm" aria-expanded={editing === u.id} aria-label={`${t('Edit')} ${u.name}`} onClick={() => setEditing((v) => (v === u.id ? '' : u.id))}>{t('Edit')}</button>}</div>
                {editing === u.id && <PersonEditor person={u} done={(changed) => { setEditing(''); if (changed) reload(); }} />}</li>))}
            </ul>)}
        </>
      )}
    </>
  );
}

export function Audit() {
  const { data, loading } = useApi<{ events: { id: number; action: string; actor: string | null; at: string; meta: Record<string, unknown> }[] }>('/audit');
  return (
    <>
      <PageHead title="Audit log" sub="The latest 200 events. Entries cannot be edited or deleted." />
      {loading ? <Loading /> : (
        <div className="scroll" tabIndex={0}><table className="table"><thead><tr><th>{t('When')}</th><th>{t('Who')}</th><th>{t('Action')}</th><th>{t('Details')}</th></tr></thead>
          <tbody>{data?.events.map((e) => <tr key={e.id}><td>{fmtTime(e.at)}</td><td>{e.actor ?? t('System')}</td><td>{e.action}</td><td>{Object.keys(e.meta).length ? JSON.stringify(e.meta) : '—'}</td></tr>)}</tbody></table></div>
      )}
    </>
  );
}
