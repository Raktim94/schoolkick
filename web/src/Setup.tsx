import { useState } from 'react';
import { api } from './api';
import { ImportBox } from './ImportBox';
import { pl, t } from './i18n';
import { Qr } from './Qr';
import { Link } from './router';
import { fmtTime, Loading, Meter, PageHead, Status, useAction, useApi } from './ui';

type SetupStatus = {
  counts: { classes: number; teachers: number; teachersWithoutClass: number; learners: number; learnersWithoutClass: number; learnersWithoutParent: number; parents: number; pending: number; activeYear: boolean };
  mailConfigured: boolean; steps: { id: string; done: boolean }[];
};
type Person = { id: string; name: string; email: string; role: string; invitedAt: string | null; expiresAt: string | null; error: string | null; status: 'not_sent' | 'sent' | 'expired' | 'failed' };
type Sheet = { expiresInDays: number; people: { id: string; name: string; email: string; role: string; link: string }[] };

/** Who has not chosen a password yet: when they were invited, when the link runs out, and whether the mail failed. Resend one person, or print a QR sign-in sheet for people with no email. */
function Invitations({ owner, mailConfigured, onChange }: { owner: boolean; mailConfigured: boolean; onChange: () => void }) {
  const list = useApi<{ people: Person[] }>('/setup/invitations');
  const act = useAction();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const people = list.data?.people ?? [];
  const state = (p: Person) => p.status === 'sent' ? t('Invited, link valid until {when}', { when: fmtTime(p.expiresAt!) }) : p.status === 'expired' ? t('Link expired {when}', { when: fmtTime(p.expiresAt!) }) : p.status === 'failed' ? t('Email failed: {why}', { why: p.error ?? '' }) : t('Not invited yet');
  const resend = (p: Person) => act.run(async () => { await api('POST', `/setup/invite/${p.id}`); list.reload(); onChange(); return t('Invitation sent to {name}.', { name: p.name }); });
  const print = (ids?: string[]) => act.run(async () => { setSheet(await api<Sheet>('POST', '/setup/sheet', ids ? { ids } : {})); });
  if (sheet) return (
    <section className="sheet" aria-label={t('Sign-in sheet')}>
      <div className="page-actions"><button className="btn" onClick={() => window.print()}>{t('Print')}</button> <button className="btn secondary" onClick={() => { setSheet(null); list.reload(); }}>{t('Close')}</button></div>
      <p className="muted">{t('Each person scans their own code or opens their own link to choose a password. A link works once and stops working after {n} days. Keep this sheet safe: anyone holding a link can set that person’s password.', { n: sheet.expiresInDays })}</p>
      <ul className="sheet-grid plain">{sheet.people.map((x) => (
        <li key={x.id}><Qr value={x.link} size={140} label={t('Sign-in code for {name}', { name: x.name })} /><b>{x.name}</b><span className="muted small">{x.email}</span></li>))}</ul>
    </section>);
  if (list.loading && !list.data) return <Loading />;
  if (!people.length) return <p className="muted">{t('Everyone has chosen a password.')}</p>;
  return (
    <div className="invitations">
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <div className="scroll" tabIndex={0}><table className="table"><thead><tr><th>{t('Person')}</th><th>{t('Invitation')}</th><th><span className="sr">{t('Actions')}</span></th></tr></thead>
        <tbody>{people.map((p) => (
          <tr key={p.id}><td><b>{p.name}</b><br /><span className="muted small">{p.email}</span></td>
            <td><span className={`pill ${p.status === 'sent' ? 'ok' : p.status === 'failed' ? 'bad' : ''}`}>{p.status === 'sent' ? t('Sent') : p.status === 'not_sent' ? t('Not sent') : p.status === 'expired' ? t('Expired') : t('Failed')}</span> <span className="muted small">{state(p)}</span></td>
            <td>{owner && mailConfigured && <button className="btn secondary" disabled={act.busy} onClick={() => resend(p)}>{p.status === 'not_sent' ? t('Send') : t('Resend')}</button>}</td></tr>))}</tbody></table></div>
      {owner && <p><button className="btn secondary" disabled={act.busy} onClick={() => print()}>{t('Print a QR sign-in sheet for everyone')}</button> <span className="muted small">{t('For schools without email, or people who did not get theirs.')}</span></p>}
    </div>);
}

/** Five steps from an empty school to teachers taking attendance. Every step is one CSV (or a few typed lines) and says plainly what it will do. */
export function SetupScreen({ owner }: { owner: boolean }) {
  const { data, loading, reload } = useApi<SetupStatus>('/setup/status');
  const [open, setOpen] = useState<string | null>(null);
  const inv = useAction();
  if (!data) return <><PageHead title="Set up your school" /><Loading /></>;
  const c = data.counts, done = data.steps.filter((s) => s.done).length;
  const first = data.steps.find((s) => !s.done)?.id ?? null;
  const cur = open ?? first;
  const status: Record<string, string> = {
    classes: c.classes ? pl('{n} class ready', '{n} classes ready', c.classes) : t('No classes yet'),
    teachers: c.teachers ? `${pl('{n} teacher', '{n} teachers', c.teachers)}${c.teachersWithoutClass ? `, ${t('{n} without a class', { n: c.teachersWithoutClass })}` : `, ${t('all have classes')}`}` : t('No teachers yet'),
    students: c.learners ? `${pl('{n} student', '{n} students', c.learners)}${c.learnersWithoutClass ? `, ${t('{n} not in a class', { n: c.learnersWithoutClass })}` : `, ${t('all in a class')}`}` : t('No students yet'),
    parents: c.learners ? (c.learnersWithoutParent ? pl('{n} student without a parent linked', '{n} students without a parent linked', c.learnersWithoutParent) : pl('{n} parent linked', '{n} parents linked', c.parents)) : t('Add students first'),
    invite: c.pending ? pl('{n} person still to invite', '{n} people still to invite', c.pending) : (c.learners ? t('Everyone has been invited') : t('Nothing to send yet')),
  };
  const origin = location.origin + '/app';
  const step = (id: string, n: number, title: string, body: React.ReactNode) => {
    const d = data.steps.find((s) => s.id === id)!.done, isOpen = cur === id;
    return (
      <li key={id} className={`step${d ? ' done' : ''}${isOpen ? ' open' : ''}`}>
        <button type="button" className="step-head" aria-expanded={isOpen} aria-controls={`step-${id}`} onClick={() => setOpen(isOpen ? '' : id)}>
          <span className="step-n" aria-hidden="true">{d ? '✓' : n}</span>
          <span className="step-t"><b>{t(title)}</b><span className="muted">{status[id]}</span></span>
          <span className="step-state">{d ? t('Done') : isOpen ? '' : t('Open')}</span>
        </button>
        {isOpen && <div id={`step-${id}`} className="step-body">{body}</div>}
      </li>);
  };
  return (
    <div className={loading ? 'dim' : ''}>
      <PageHead title="Set up your school" sub="Five short steps. Each one is a spreadsheet saved as CSV. You can stop any time and come back." />
      <div className="setup-progress"><Meter value={done} max={data.steps.length} label={t('Setup progress')} /><span>{t('{done} of {total} done', { done, total: data.steps.length })}</span></div>
      <ol className="steps">
        {step('classes', 1, 'Add your classes', <ImportBox kind="classes" lines header="name" help="Classes or sections, for example Class 6A. You can also skip this: the next steps create any class they mention." onDone={reload} />)}
        {step('teachers', 2, 'Add teachers and give them their classes', owner
          ? <><ImportBox kind="staff" header="name,email,role,employee_no,designation,classes" mailConfigured={data.mailConfigured} help="One row per teacher. In the classes column put the classes they teach, separated by a semicolon. A teacher sees only those classes." onDone={reload} />
              <p className="muted small-print">{t('Adding just one teacher? Use')} <Link to="/people">{t('People')}</Link>.</p></>
          : <p className="muted">{t('Only the owner of the school can add staff. Ask them to open this page.')}</p>)}
        {step('students', 3, 'Add students, their class and their parents', <ImportBox kind="learners" header="name,external_id,class,guardian_name,guardian_email" mailConfigured={data.mailConfigured} help="One row per student: name, student ID, class, and the parent’s name and email. Parent accounts are created and linked for you. Several parents go in one cell, separated by a semicolon." onDone={reload} />)}
        {step('parents', 4, 'Link parents who are still missing', <>
          {c.learnersWithoutParent > 0 && <Status kind="info">{pl('{n} student has no parent linked yet.', '{n} students have no parent linked yet.', c.learnersWithoutParent)} <Link to="/learners">{t('See who')}</Link></Status>}
          <ImportBox kind="links" header="student_id,guardian_email,guardian_name" help="Connect students you already added to parents: one row per student and parent. A brother and sister share a parent by using the same email on both rows." onDone={reload} />
          <details className="more"><summary>{t('Put existing students into more classes')}</summary><ImportBox kind="enrolments" header="student_id,class" onDone={reload} /></details></>)}
        {step('invite', 5, 'Invite everyone', <>
          <p className="muted">{t('New accounts get a random password nobody knows. People choose their own the first time, from a link in an email or with “Forgot your password?” on the sign-in page.')}</p>
          {data.mailConfigured ? (
            <><p><button className="btn" disabled={inv.busy || !c.pending || !owner} onClick={() => inv.run(async () => { const r = await api<{ invited: number }>('POST', '/setup/invite'); reload(); return pl('{n} invitation on the way.', '{n} invitations on the way.', r.invited); })}>{c.pending ? pl('Email {n} invitation', 'Email {n} invitations', c.pending) : t('Nobody is waiting')}</button></p>{inv.msg && <Status kind={inv.msg.kind}>{inv.msg.text}</Status>}</>
          ) : <Status kind="info">{t('This server cannot send email yet (the SMTP_URL setting). Use the QR sign-in sheet below, or tell people to open {url}, choose “Forgot your password?” and type their email address.', { url: origin })}</Status>}
          <Invitations owner={owner} mailConfigured={data.mailConfigured} onChange={reload} />
          <p className="muted">{t('Sign-in address to share:')} <code>{origin}</code></p>
          <p><Link className="btn secondary" to="/">{t('Go to the dashboard')}</Link></p></>)}
      </ol>
      <p className="muted">{t('Need to do this from your own website or with an AI assistant? See')} <Link to="/integrations">{t('Website and AI')}</Link>.</p>
    </div>
  );
}
