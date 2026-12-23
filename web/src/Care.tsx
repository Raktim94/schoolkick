import { t } from './i18n';
import { confirmDialog, promptDialog } from './dialogs';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { Empty, fmtTime, Loading, PageHead, Status, useAction, useApi } from './ui';

const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;

type Household = { grants: { userId: string; name: string; email: string; kind: string; canPay: boolean; startsOn: string | null; endsOn: string | null; purpose: string; authorizedBy: string; inForce: boolean }[]; history: { change: string; person: string; actor: string; at: string; note: string | null }[]; emergencyContacts: { id: string; name: string; relationship: string; phone: string; retainUntil: string }[] };

/** Guardians, restrictions and emergency contacts for one learner, with the change history. */
export function HouseholdScreen() {
  const learners = useApi<{ learners: { id: string; name: string }[] }>('/learners');
  const [id, setId] = useState('');
  const h = useApi<Household>(id ? `/learners/${id}/household` : null);
  const act = useAction();
  const call = (method: 'PUT' | 'POST', path: string, body: object, ok: string) => act.run(async () => { await api(method, `/learners/${id}/${path}`, body); h.reload(); return ok; });
  return (
    <>
      <PageHead title="Household" sub="Who may see this learner, and who to call. Every change is recorded with a reason; every view of contact details is audited." />
      <label>{t('Learner')}<select value={id} onChange={(e) => setId(e.target.value)}><option value="">{t('Choose…')}</option>{learners.data?.learners.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {id && (h.loading && !h.data ? <Loading /> : h.data && <>
        <h2>{t('Guardians')}</h2>
        {!h.data.grants.length ? <Empty title={t('No guardian linked')} /> : <table className="table"><thead><tr><th>{t('Person')}</th><th>{t('Access')}</th><th>{t('Pays')}</th><th>{t('Dates')}</th><th>{t('Purpose')}</th><th><span className="sr">{t('Actions')}</span></th></tr></thead><tbody>{h.data.grants.map((g) => (
          <tr key={g.userId}><td>{g.name}<br /><span className="muted">{g.email}</span></td><td>{g.kind === 'restricted' ? t('Restricted: no access') : g.inForce ? t('In force') : t('Not in force')}</td><td>{g.canPay ? t('Yes') : t('No')}</td><td>{g.startsOn ?? t('any')}{' '}{t('to')}{' '}{g.endsOn ?? t('open')}</td><td>{g.purpose}<br /><span className="muted">{t('by {authorizedBy}', { authorizedBy: g.authorizedBy })}</span></td>
            <td>{g.kind === 'guardian' && g.inForce && <button className="btn secondary" onClick={async () => { const reason = await promptDialog(`Withdraw ${g.name}'s access now?`, 'Reason', 'Withdraw'); if (reason) void call('POST', 'household/withdraw', { userId: g.userId, reason }, 'Access withdrawn.'); }}>{t('Withdraw')}</button>}</td></tr>))}</tbody></table>}
        <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; void call('PUT', 'household/guardians', { email: val(e, 'email'), kind: val(e, 'kind'), purpose: val(e, 'purpose'), authorizedBy: val(e, 'by'), canPay: (f.elements.namedItem('pay') as HTMLInputElement).checked }, 'Saved.').then(() => f.reset()); }}>
          <label>{t('Guardian email')}<input name="email" type="email" required /></label><label>{t('Access')}<select name="kind"><option value="guardian">{t('Guardian')}</option><option value="restricted">{t('Restricted (block)')}</option></select></label>
          <label>{t('Purpose')}<input name="purpose" required minLength={3} placeholder={t('Mother')} /></label><label>{t('Authorised by')}<input name="by" required minLength={2} placeholder={t('Admission form')} /></label>
          <label className="check"><input name="pay" type="checkbox" defaultChecked />{' '}{t('Can pay fees')}</label><button className="btn">{t('Save')}</button></form>
        <h2>{t('Emergency contacts')}</h2>
        {!h.data.emergencyContacts.length ? <Empty title={t('No emergency contacts')} /> : <ul className="plain">{h.data.emergencyContacts.map((c) => <li key={c.id}>{c.name} ({c.relationship}): <a href={`tel:${c.phone}`}>{c.phone}</a> <span className="muted">{t('kept until {retainUntil}', { retainUntil: c.retainUntil })}</span> <button className="link" onClick={async () => { if (await confirmDialog(`Remove ${c.name} and erase the number?`, 'Remove', true)) act.run(async () => { await api('POST', `/emergency-contacts/${c.id}/remove`); h.reload(); return t('Removed.'); }); }}>{t('Remove')}</button></li>)}</ul>}
        <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; void call('POST', 'emergency-contacts', { name: val(e, 'name'), relationship: val(e, 'rel'), phone: val(e, 'phone') }, 'Contact added.').then(() => f.reset()); }}>
          <label>{t('Name')}<input name="name" required /></label><label>{t('Relationship')}<input name="rel" required /></label><label>{t('Phone')}<input name="phone" type="tel" required /></label><button className="btn secondary">{t('Add contact')}</button></form>
        <h2>{t('History')}</h2>
        {!h.data.history.length ? <Empty title={t('No changes yet')} /> : <ul className="plain">{h.data.history.map((x, i) => <li key={i}>{t('{date}: {change} for {person} by {actor}', { date: fmtTime(x.at), change: x.change, person: x.person, actor: x.actor })}{x.note ? `. ${x.note}` : ''}</li>)}</ul>}
      </>)}
    </>
  );
}

type Notif = { id: string; template: string; status: string; attempts: number; lastError: string | null; skippedReason: string | null; createdAt: string; recipient: string; learner: string | null };
/** Delivery status, failures with retry, and exactly what each email says. */
export function NotificationsScreen() {
  const [status, setStatus] = useState('');
  const n = useApi<{ counts: Record<string, number>; notifications: Notif[] }>(`/notifications${status ? `?status=${status}` : ''}`);
  const tpl = useApi<{ templates: { template: string; subject: string; text: string }[] }>('/notifications/templates');
  const act = useAction();
  return (
    <>
      <PageHead title="Messages" sub="Whether families received what we sent, and what each message says." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <p>{Object.entries(n.data?.counts ?? {}).map(([k2, v]) => `${v} ${k2}`).join(' · ') || t('Nothing sent yet.')}</p>
      <label>{t('Show')}<select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t('All')}</option><option value="pending">{t('Waiting to send')}</option><option value="sent">{t('Sent')}</option><option value="dead">{t('Failed for good')}</option><option value="skipped">{t('Skipped')}</option></select></label>
      {n.loading && !n.data ? <Loading /> : !n.data?.notifications.length ? <Empty title={t('No messages')} /> : (
        <table className="table"><thead><tr><th>{t('When')}</th><th>{t('To')}</th><th>{t('Message')}</th><th>{t('Status')}</th><th><span className="sr">{t('Actions')}</span></th></tr></thead><tbody>{n.data.notifications.map((m) => (
          <tr key={m.id}><td>{fmtTime(m.createdAt)}</td><td>{m.recipient}{m.learner ? <><br /><span className="muted">{t('about {learner}', { learner: m.learner })}</span></> : null}</td><td>{tpl.data?.templates.find((x) => x.template === m.template)?.subject ?? m.template.replace(/_/g, ' ')}</td>
            <td>{m.status}{m.attempts > 1 ? t(', {attempts} tries', { attempts: m.attempts }) : ''}{m.skippedReason ? `: ${m.skippedReason}` : ''}{m.lastError ? `: ${m.lastError}` : ''}</td>
            <td>{m.status === 'dead' && <button className="btn secondary" disabled={act.busy} onClick={() => act.run(async () => { await api('POST', `/notifications/${m.id}/retry`); n.reload(); return t('Queued again.'); })}>{t('Retry')}</button>}</td></tr>))}</tbody></table>
      )}
      <details className="import"><summary>{t('What each message says')}</summary>
        {tpl.data?.templates.map((t) => <div key={t.template}><h3>{t.subject}</h3><pre className="mail">{t.text}</pre></div>)}</details>
    </>
  );
}

type Runs = { runs: { id: number; kind: string; outcome: string; durationSeconds: number | null; note: string | null; at: string; actor: string }[]; backup: { lastOk: string | null; overdue: boolean; staleAfterDays: number }; restoreDrill: { lastOk: string | null; overdue: boolean; staleAfterDays: number } };
const KIND = { backup: 'Backup', restore_drill: 'Restore drill', export: 'Export' } as const;
/** Owner-only: are backups recent, has a restore been rehearsed, and a download of every record. */
export function DataSafety() {
  const r = useApi<Runs>('/ops/runs');
  const act = useAction();
  const log = (e: FormEvent) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; const d = val(e, 'dur'); act.run(async () => { await api('POST', '/ops/runs', { kind: val(e, 'kind'), outcome: val(e, 'outcome'), ...(d && { durationSeconds: Number(d) }), note: val(e, 'note') || undefined }); f.reset(); r.reload(); return t('Recorded.'); }); };
  const line = (label: string, x: Runs['backup']) => <li className="card static"><b>{label}</b><span>{x.lastOk ? t('Last good run {date}', { date: fmtTime(x.lastOk) }) : t('No good run recorded')}</span>{x.overdue ? <Status kind="error">{t('Overdue: expected at least every {staleAfterDays} days.', { staleAfterDays: x.staleAfterDays })}</Status> : <span>{t('On schedule.')}</span>}</li>;
  return (
    <>
      <PageHead title="Data safety" sub="Backups, restore drills and a full export. A backup you have never restored is a guess."><a className="btn secondary" href="/api/v1/export" download>{t('Download all records (JSON)')}</a></PageHead>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {r.loading && !r.data ? <Loading /> : r.data && <>
        <ul className="cards">{line('Backup', r.data.backup)}{line('Restore drill', r.data.restoreDrill)}</ul>
        <form className="row" onSubmit={log}>
          <label>{t('What ran')}<select name="kind">{Object.entries(KIND).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label>{t('Result')}<select name="outcome"><option value="ok">{t('Worked')}</option><option value="failed">{t('Failed')}</option></select></label>
          <label>{t('Seconds taken')}<input name="dur" type="number" min="0" /></label><label>{t('Note')}<input name="note" maxLength={300} /></label><button className="btn secondary">{t('Record run')}</button></form>
        {!r.data.runs.length ? <Empty title={t('Nothing recorded')} hint={t('Run deploy/backup.sh, then record it here.')} /> : <table className="table"><thead><tr><th>{t('When')}</th><th>{t('Run')}</th><th>{t('Result')}</th><th>{t('Took')}</th><th>{t('Note')}</th></tr></thead><tbody>{r.data.runs.map((x) => <tr key={x.id}><td>{fmtTime(x.at)}</td><td>{KIND[x.kind as keyof typeof KIND]}</td><td>{x.outcome === 'ok' ? t('Worked') : t('Failed')}</td><td>{x.durationSeconds ?? '—'}</td><td>{x.note ?? ''}</td></tr>)}</tbody></table>}
      </>}
    </>
  );
}
