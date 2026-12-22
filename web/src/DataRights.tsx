import { promptDialog } from './dialogs';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { t } from './i18n';
import { Empty, fmtTime, Loading, PageHead, Status, useAction, useApi } from './ui';

const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;
const KINDS: [string, string][] = [['notifications', 'Sent messages and alerts'], ['visitors', 'Visitor log (signed out)'], ['clinic_visits', 'Clinic visits'], ['incidents', 'Closed incident records'], ['financial', 'Financial records (legal minimum)']];

/** Retention rules, the erase job (always dry-run first), consent register, subject access download and deletion requests. */
export function DataRightsScreen({ owner }: { owner: boolean }) {
  const ret = useApi<{ rules: { dataType: string; keepDays: number; autoErase: boolean }[]; runs: { id: string; dryRun: boolean; counts: Record<string, number>; createdAt: string }[] }>('/data-rights/retention');
  const consents = useApi<{ consents: { learnerId: string; learner: string; purpose: string; granted: boolean; givenBy: string; recordedAt: string }[] }>('/data-rights/consents');
  const reqs = useApi<{ requests: { id: string; learner: string; requestedBy: string; reason: string | null; status: string; createdAt: string }[] }>('/data-rights/deletion-requests');
  const learners = useApi<{ learners: { id: string; name: string }[] }>('/learners');
  const act = useAction();
  const [confirming, setConfirming] = useState(false), [typed, setTyped] = useState('');
  const days = (k: string) => ret.data?.rules.find((r) => r.dataType === k)?.keepDays;
  const options = learners.data?.learners.map((l) => <option key={l.id} value={l.id}>{l.name}</option>);
  const erase = (dryRun: boolean) => act.run(async () => {
    const r = await api<{ counts: Record<string, number> }>('POST', '/data-rights/erase', { dryRun });
    ret.reload();
    return `${dryRun ? 'Would erase' : 'Erased'}: ${r.counts.notifications} messages, ${r.counts.visitors} visitor entries.`;
  });
  return (
    <>
      <PageHead title="Data rights" sub="Keep personal data only as long as you need it, record consent, and answer requests from families." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}

      <h2>How long we keep things</h2>
      {ret.loading && !ret.data ? <Loading /> : (
        <ul className="plain">{KINDS.map(([k, label]) => (
          <li key={k}>
            <form className="row" onSubmit={(e) => { e.preventDefault(); act.run(async () => { await api('PUT', '/data-rights/retention', { dataType: k, keepDays: Number(val(e, 'keepDays')), autoErase: (e.currentTarget.elements.namedItem('autoErase') as HTMLInputElement | null)?.checked === true }); ret.reload(); return 'Saved.'; }); }}>
              <label>{label}<input name="keepDays" type="number" min={30} max={36500} defaultValue={days(k) ?? ''} key={days(k) ?? 'none'} required disabled={!owner} /></label>
              <span className="muted">days</span>
              {k !== 'financial' && <label className="check"><input name="autoErase" type="checkbox" defaultChecked={ret.data?.rules.find((r) => r.dataType === k)?.autoErase ?? false} key={String(ret.data?.rules.find((r) => r.dataType === k)?.autoErase)} disabled={!owner} /> Erase automatically every day</label>}
              {owner && <button className="btn secondary">Save</button>}
            </form>
          </li>))}</ul>)}
      {owner && <div className="row"><button className="btn secondary" disabled={act.busy} onClick={() => erase(true)}>Preview erase</button>
        <button className="btn" disabled={act.busy} onClick={() => setConfirming((v) => !v)} aria-expanded={confirming}>{t('Erase now')}</button></div>}
      {owner && confirming && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); setConfirming(false); setTyped(''); erase(false); }}>
          <label>{t('This permanently erases messages and visitor entries that are older than their retention period. It cannot be undone and is recorded in the audit log. Use Preview erase first to see the numbers. Type ERASE to confirm.')}<input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>
          <button className="btn" disabled={typed !== 'ERASE' || act.busy}>{t('Erase for good')}</button>
        </form>)}
      {!!ret.data?.runs.length && <ul className="plain">{ret.data.runs.slice(0, 5).map((r) => <li key={r.id}><span className="muted">{fmtTime(r.createdAt)}</span> {r.dryRun ? 'Preview' : 'Erased'}: {r.counts.notifications} messages, {r.counts.visitors} visitor entries</li>)}</ul>}

      <h2>Consent register</h2>
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', '/data-rights/consents', { learnerId: val(e, 'learnerId'), purpose: val(e, 'purpose'), granted: val(e, 'granted') === 'yes', givenBy: val(e, 'givenBy') }); f.reset(); consents.reload(); return 'Recorded.'; }); }}>
        <label>Learner<select name="learnerId" required>{options}</select></label>
        <label>For<input name="purpose" required maxLength={100} placeholder="Photos on the website" /></label>
        <label>Answer<select name="granted"><option value="yes">Given</option><option value="no">Withdrawn</option></select></label>
        <label>By<input name="givenBy" required maxLength={120} placeholder="Parent name" /></label>
        <button className="btn secondary">Record</button></form>
      {consents.loading && !consents.data ? <Loading /> : !consents.data?.consents.length ? <Empty title="No consent recorded" /> : (
        <div className="scroll" tabIndex={0}><table className="table"><thead><tr><th>Learner</th><th>For</th><th>Answer</th><th>By</th><th>When</th></tr></thead>
          <tbody>{consents.data.consents.map((c) => <tr key={c.learnerId + c.purpose}><td>{c.learner}</td><td>{c.purpose}</td><td>{c.granted ? 'Given' : 'Withdrawn'}</td><td>{c.givenBy}</td><td>{fmtTime(c.recordedAt)}</td></tr>)}</tbody></table></div>)}

      <h2>Requests from families</h2>
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', '/data-rights/deletion-requests', { learnerId: val(e, 'learnerId'), requestedBy: val(e, 'requestedBy'), reason: val(e, 'reason') || undefined }); f.reset(); reqs.reload(); return 'Request logged.'; }); }}>
        <label>Learner<select name="learnerId" required>{options}</select></label>
        <label>Asked by<input name="requestedBy" required maxLength={120} /></label>
        <label>Reason<input name="reason" maxLength={500} /></label>
        <button className="btn secondary">Log deletion request</button></form>
      <form className="row" onSubmit={(e) => { e.preventDefault(); window.location.href = `/api/v1/data-rights/learners/${val(e, 'learnerId')}/export`; }}>
        <label>Copy of a learner’s data<select name="learnerId" required>{options}</select></label><button className="btn secondary">Download</button></form>
      {reqs.loading && !reqs.data ? <Loading /> : !reqs.data?.requests.length ? <Empty title="No deletion requests" /> : (
        <ul className="plain">{reqs.data.requests.map((r) => (
          <li key={r.id}><b>{r.learner}</b> <span className="muted">asked by {r.requestedBy}, {fmtTime(r.createdAt)}{r.reason ? ` · ${r.reason}` : ''}</span> {r.status === 'pending' ? (owner ? <>
            <button className="btn secondary" onClick={async () => { const note = await promptDialog('Why are you approving this? Personal details will be erased; invoices and payments are kept.', 'Reason', 'Erase'); if (note) act.run(async () => { await api('POST', `/data-rights/deletion-requests/${r.id}/decide`, { decision: 'approve', note }); reqs.reload(); return 'Details erased.'; }); }}>Approve</button>{' '}
            <button className="link" onClick={async () => { const note = await promptDialog('Why are you declining?', 'Reason', 'Decline'); if (note) act.run(async () => { await api('POST', `/data-rights/deletion-requests/${r.id}/decide`, { decision: 'reject', note }); reqs.reload(); return 'Declined.'; }); }}>Decline</button></> : <span className="muted">Waiting for the owner</span>) : <b>{r.status === 'approved' ? 'Erased' : 'Declined'}</b>}</li>))}</ul>)}
    </>
  );
}
