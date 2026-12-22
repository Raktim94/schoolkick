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
    return t(dryRun ? 'Would erase: {messages} messages, {visitors} visitor entries.' : 'Erased: {messages} messages, {visitors} visitor entries.', { messages: r.counts.notifications, visitors: r.counts.visitors });
  });
  return (
    <>
      <PageHead title="Data rights" sub="Keep personal data only as long as you need it, record consent, and answer requests from families." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}

      <h2>{t('How long we keep things')}</h2>
      {ret.loading && !ret.data ? <Loading /> : (
        <ul className="plain">{KINDS.map(([k, label]) => (
          <li key={k}>
            <form className="row" onSubmit={(e) => { e.preventDefault(); act.run(async () => { await api('PUT', '/data-rights/retention', { dataType: k, keepDays: Number(val(e, 'keepDays')), autoErase: (e.currentTarget.elements.namedItem('autoErase') as HTMLInputElement | null)?.checked === true }); ret.reload(); return t('Saved.'); }); }}>
              <label>{label}<input name="keepDays" type="number" min={30} max={36500} defaultValue={days(k) ?? ''} key={days(k) ?? 'none'} required disabled={!owner} /></label>
              <span className="muted">{t('days')}</span>
              {k !== 'financial' && <label className="check"><input name="autoErase" type="checkbox" defaultChecked={ret.data?.rules.find((r) => r.dataType === k)?.autoErase ?? false} key={String(ret.data?.rules.find((r) => r.dataType === k)?.autoErase)} disabled={!owner} />{' '}{t('Erase automatically every day')}</label>}
              {owner && <button className="btn secondary">{t('Save')}</button>}
            </form>
          </li>))}</ul>)}
      {owner && <div className="row"><button className="btn secondary" disabled={act.busy} onClick={() => erase(true)}>{t('Preview erase')}</button>
        <button className="btn" disabled={act.busy} onClick={() => setConfirming((v) => !v)} aria-expanded={confirming}>{t('Erase now')}</button></div>}
      {owner && confirming && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); setConfirming(false); setTyped(''); erase(false); }}>
          <label>{t('This permanently erases messages and visitor entries that are older than their retention period. It cannot be undone and is recorded in the audit log. Use Preview erase first to see the numbers. Type ERASE to confirm.')}<input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>
          <button className="btn" disabled={typed !== 'ERASE' || act.busy}>{t('Erase for good')}</button>
        </form>)}
      {!!ret.data?.runs.length && <ul className="plain">{ret.data.runs.slice(0, 5).map((r) => <li key={r.id}><span className="muted">{fmtTime(r.createdAt)}</span> {r.dryRun ? t('Preview') : t('Erased')}{t(': {notifications} messages, {visitors} visitor entries', { notifications: r.counts.notifications, visitors: r.counts.visitors })}</li>)}</ul>}

      <h2>{t('Consent register')}</h2>
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', '/data-rights/consents', { learnerId: val(e, 'learnerId'), purpose: val(e, 'purpose'), granted: val(e, 'granted') === 'yes', givenBy: val(e, 'givenBy') }); f.reset(); consents.reload(); return t('Recorded.'); }); }}>
        <label>{t('Learner')}<select name="learnerId" required>{options}</select></label>
        <label>{t('For')}<input name="purpose" required maxLength={100} placeholder={t('Photos on the website')} /></label>
        <label>{t('Answer')}<select name="granted"><option value="yes">{t('Given')}</option><option value="no">{t('Withdrawn')}</option></select></label>
        <label>{t('By')}<input name="givenBy" required maxLength={120} placeholder={t('Parent name')} /></label>
        <button className="btn secondary">{t('Record')}</button></form>
      {consents.loading && !consents.data ? <Loading /> : !consents.data?.consents.length ? <Empty title={t('No consent recorded')} /> : (
        <div className="scroll" tabIndex={0}><table className="table"><thead><tr><th>{t('Learner')}</th><th>{t('For')}</th><th>{t('Answer')}</th><th>{t('By')}</th><th>{t('When')}</th></tr></thead>
          <tbody>{consents.data.consents.map((c) => <tr key={c.learnerId + c.purpose}><td>{c.learner}</td><td>{c.purpose}</td><td>{c.granted ? t('Given') : t('Withdrawn')}</td><td>{c.givenBy}</td><td>{fmtTime(c.recordedAt)}</td></tr>)}</tbody></table></div>)}

      <h2>{t('Requests from families')}</h2>
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', '/data-rights/deletion-requests', { learnerId: val(e, 'learnerId'), requestedBy: val(e, 'requestedBy'), reason: val(e, 'reason') || undefined }); f.reset(); reqs.reload(); return t('Request logged.'); }); }}>
        <label>{t('Learner')}<select name="learnerId" required>{options}</select></label>
        <label>{t('Asked by')}<input name="requestedBy" required maxLength={120} /></label>
        <label>{t('Reason')}<input name="reason" maxLength={500} /></label>
        <button className="btn secondary">{t('Log deletion request')}</button></form>
      <form className="row" onSubmit={(e) => { e.preventDefault(); window.location.href = `/api/v1/data-rights/learners/${val(e, 'learnerId')}/export`; }}>
        <label>{t('Copy of a learner’s data')}<select name="learnerId" required>{options}</select></label><button className="btn secondary">{t('Download')}</button></form>
      {reqs.loading && !reqs.data ? <Loading /> : !reqs.data?.requests.length ? <Empty title={t('No deletion requests')} /> : (
        <ul className="plain">{reqs.data.requests.map((r) => (
          <li key={r.id}><b>{r.learner}</b> <span className="muted">{t('asked by {requestedBy}, {date}', { requestedBy: r.requestedBy, date: fmtTime(r.createdAt) })}{r.reason ? ` · ${r.reason}` : ''}</span> {r.status === 'pending' ? (owner ? <>
            <button className="btn secondary" onClick={async () => { const note = await promptDialog('Why are you approving this? Personal details will be erased; invoices and payments are kept.', 'Reason', 'Erase'); if (note) act.run(async () => { await api('POST', `/data-rights/deletion-requests/${r.id}/decide`, { decision: 'approve', note }); reqs.reload(); return t('Details erased.'); }); }}>{t('Approve')}</button>{' '}
            <button className="link" onClick={async () => { const note = await promptDialog('Why are you declining?', 'Reason', 'Decline'); if (note) act.run(async () => { await api('POST', `/data-rights/deletion-requests/${r.id}/decide`, { decision: 'reject', note }); reqs.reload(); return t('Declined.'); }); }}>{t('Decline')}</button></> : <span className="muted">{t('Waiting for the owner')}</span>) : <b>{r.status === 'approved' ? t('Erased') : t('Declined')}</b>}</li>))}</ul>)}
    </>
  );
}
