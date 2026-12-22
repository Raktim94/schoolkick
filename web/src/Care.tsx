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
      <label>Learner<select value={id} onChange={(e) => setId(e.target.value)}><option value="">Choose…</option>{learners.data?.learners.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {id && (h.loading && !h.data ? <Loading /> : h.data && <>
        <h2>Guardians</h2>
        {!h.data.grants.length ? <Empty title="No guardian linked" /> : <table className="table"><thead><tr><th>Person</th><th>Access</th><th>Pays</th><th>Dates</th><th>Purpose</th><th /></tr></thead><tbody>{h.data.grants.map((g) => (
          <tr key={g.userId}><td>{g.name}<br /><span className="muted">{g.email}</span></td><td>{g.kind === 'restricted' ? 'Restricted: no access' : g.inForce ? 'In force' : 'Not in force'}</td><td>{g.canPay ? 'Yes' : 'No'}</td><td>{g.startsOn ?? 'any'} to {g.endsOn ?? 'open'}</td><td>{g.purpose}<br /><span className="muted">by {g.authorizedBy}</span></td>
            <td>{g.kind === 'guardian' && g.inForce && <button className="btn secondary" onClick={async () => { const reason = await promptDialog(`Withdraw ${g.name}'s access now?`, 'Reason', 'Withdraw'); if (reason) void call('POST', 'household/withdraw', { userId: g.userId, reason }, 'Access withdrawn.'); }}>Withdraw</button>}</td></tr>))}</tbody></table>}
        <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; void call('PUT', 'household/guardians', { email: val(e, 'email'), kind: val(e, 'kind'), purpose: val(e, 'purpose'), authorizedBy: val(e, 'by'), canPay: (f.elements.namedItem('pay') as HTMLInputElement).checked }, 'Saved.').then(() => f.reset()); }}>
          <label>Guardian email<input name="email" type="email" required /></label><label>Access<select name="kind"><option value="guardian">Guardian</option><option value="restricted">Restricted (block)</option></select></label>
          <label>Purpose<input name="purpose" required minLength={3} placeholder="Mother" /></label><label>Authorised by<input name="by" required minLength={2} placeholder="Admission form" /></label>
          <label className="check"><input name="pay" type="checkbox" defaultChecked /> Can pay fees</label><button className="btn">Save</button></form>
        <h2>Emergency contacts</h2>
        {!h.data.emergencyContacts.length ? <Empty title="No emergency contacts" /> : <ul className="plain">{h.data.emergencyContacts.map((c) => <li key={c.id}>{c.name} ({c.relationship}): <a href={`tel:${c.phone}`}>{c.phone}</a> <span className="muted">kept until {c.retainUntil}</span> <button className="link" onClick={async () => { if (await confirmDialog(`Remove ${c.name} and erase the number?`, 'Remove', true)) act.run(async () => { await api('POST', `/emergency-contacts/${c.id}/remove`); h.reload(); return 'Removed.'; }); }}>Remove</button></li>)}</ul>}
        <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; void call('POST', 'emergency-contacts', { name: val(e, 'name'), relationship: val(e, 'rel'), phone: val(e, 'phone') }, 'Contact added.').then(() => f.reset()); }}>
          <label>Name<input name="name" required /></label><label>Relationship<input name="rel" required /></label><label>Phone<input name="phone" type="tel" required /></label><button className="btn secondary">Add contact</button></form>
        <h2>History</h2>
        {!h.data.history.length ? <Empty title="No changes yet" /> : <ul className="plain">{h.data.history.map((x, i) => <li key={i}>{fmtTime(x.at)}: {x.change} for {x.person} by {x.actor}{x.note ? `. ${x.note}` : ''}</li>)}</ul>}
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
      <p>{Object.entries(n.data?.counts ?? {}).map(([k2, v]) => `${v} ${k2}`).join(' · ') || 'Nothing sent yet.'}</p>
      <label>Show<select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="pending">Waiting to send</option><option value="sent">Sent</option><option value="dead">Failed for good</option><option value="skipped">Skipped</option></select></label>
      {n.loading && !n.data ? <Loading /> : !n.data?.notifications.length ? <Empty title="No messages" /> : (
        <table className="table"><thead><tr><th>When</th><th>To</th><th>Message</th><th>Status</th><th /></tr></thead><tbody>{n.data.notifications.map((m) => (
          <tr key={m.id}><td>{fmtTime(m.createdAt)}</td><td>{m.recipient}{m.learner ? <><br /><span className="muted">about {m.learner}</span></> : null}</td><td>{tpl.data?.templates.find((x) => x.template === m.template)?.subject ?? m.template.replace(/_/g, ' ')}</td>
            <td>{m.status}{m.attempts > 1 ? `, ${m.attempts} tries` : ''}{m.skippedReason ? `: ${m.skippedReason}` : ''}{m.lastError ? `: ${m.lastError}` : ''}</td>
            <td>{m.status === 'dead' && <button className="btn secondary" disabled={act.busy} onClick={() => act.run(async () => { await api('POST', `/notifications/${m.id}/retry`); n.reload(); return 'Queued again.'; })}>Retry</button>}</td></tr>))}</tbody></table>
      )}
      <details className="import"><summary>What each message says</summary>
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
  const log = (e: FormEvent) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; const d = val(e, 'dur'); act.run(async () => { await api('POST', '/ops/runs', { kind: val(e, 'kind'), outcome: val(e, 'outcome'), ...(d && { durationSeconds: Number(d) }), note: val(e, 'note') || undefined }); f.reset(); r.reload(); return 'Recorded.'; }); };
  const line = (label: string, x: Runs['backup']) => <li className="card static"><b>{label}</b><span>{x.lastOk ? `Last good run ${fmtTime(x.lastOk)}` : 'No good run recorded'}</span>{x.overdue ? <Status kind="error">Overdue: expected at least every {x.staleAfterDays} days.</Status> : <span>On schedule.</span>}</li>;
  return (
    <>
      <PageHead title="Data safety" sub="Backups, restore drills and a full export. A backup you have never restored is a guess."><a className="btn secondary" href="/api/v1/export" download>Download all records (JSON)</a></PageHead>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {r.loading && !r.data ? <Loading /> : r.data && <>
        <ul className="cards">{line('Backup', r.data.backup)}{line('Restore drill', r.data.restoreDrill)}</ul>
        <form className="row" onSubmit={log}>
          <label>What ran<select name="kind">{Object.entries(KIND).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label>Result<select name="outcome"><option value="ok">Worked</option><option value="failed">Failed</option></select></label>
          <label>Seconds taken<input name="dur" type="number" min="0" /></label><label>Note<input name="note" maxLength={300} /></label><button className="btn secondary">Record run</button></form>
        {!r.data.runs.length ? <Empty title="Nothing recorded" hint="Run deploy/backup.sh, then record it here." /> : <table className="table"><thead><tr><th>When</th><th>Run</th><th>Result</th><th>Took</th><th>Note</th></tr></thead><tbody>{r.data.runs.map((x) => <tr key={x.id}><td>{fmtTime(x.at)}</td><td>{KIND[x.kind as keyof typeof KIND]}</td><td>{x.outcome === 'ok' ? 'Worked' : 'Failed'}</td><td>{x.durationSeconds ?? '—'}</td><td>{x.note ?? ''}</td></tr>)}</tbody></table>}
      </>}
    </>
  );
}
