import { t } from './i18n';
import { confirmDialog, promptDialog } from './dialogs';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { Qr } from './Qr';
import { Scanner, canScan } from './Scanner';
import { Empty, fmtTime, Loading, PageHead, Status, useAction, useApi } from './ui';

const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;

type ScanLine = { id: number; ok: boolean; text: string };
type CardScan = { learner: string; class: string | null; serial: number; markedPresent: boolean; alreadyToday: string | null; noClass: boolean; attendanceTaken: boolean };
/** Which kind of code this is, read from its readable half. A family check-in code carries a learner and an expiry; an ID card carries a card serial. */
const kindOf = (token: string): 'family' | 'card' | null => {
  try { const d = JSON.parse(atob(token.split('.')[0]!.replace(/-/g, '+').replace(/_/g, '/'))); return 'l' in d ? 'family' : 'c' in d ? 'card' : null; } catch { return null; }
};
const STATE_WORD: Record<string, string> = { present: 'present', absent: 'absent', late: 'late', excused: 'excused' };

/** One place to scan: the family's check-in code or a learner's ID card, with the camera or by typing. An option decides whether a card scan also takes attendance. */
function ScanDesk({ onDone }: { onDone: () => void }) {
  const [mark, setMark] = useState(true);
  const [cam, setCam] = useState(false);
  const [log, setLog] = useState<ScanLine[]>([]);
  const n = useRef(0), busy = useRef(false), markRef = useRef(mark);
  markRef.current = mark;
  const add = (ok: boolean, text: string) => setLog((l) => [{ id: ++n.current, ok, text }, ...l].slice(0, 8));
  const submit = async (raw: string) => {
    const token = raw.trim(); if (!token || busy.current) return; busy.current = true;
    try {
      if (kindOf(token) === 'card') {
        const r = await api<CardScan>('POST', '/gate/scan-card', { token, markAttendance: markRef.current });
        const who = `${r.learner}${r.class ? `, ${r.class}` : ''}`;
        add(true, r.markedPresent ? `${who}: marked present.` : r.alreadyToday ? `${who}: already ${STATE_WORD[r.alreadyToday] ?? r.alreadyToday} today.` : !r.attendanceTaken ? `${who}: genuine card. Attendance not taken.` : r.noClass ? `${who}: genuine card, but not in a class, so no attendance was taken.` : `${who}: checked.`);
      } else {
        const r = await api<{ learner: string; markedPresent: boolean }>('POST', '/gate/scan', { token });
        add(true, `${r.learner}: ${r.markedPresent ? 'marked present' : 'already marked today'}.`);
      }
      onDone();
    } catch (e) { add(false, (e as Error).message); } finally { busy.current = false; }
  };
  return (
    <>
      <h2>{t('Scan a code')}</h2>
      <p className="muted">{t('Scan a learner’s ID card or the code on a family’s phone.')}</p>
      <label className="check"><input type="checkbox" checked={mark} onChange={(e) => setMark(e.target.checked)} />{' '}{t('Mark present when I scan an ID card')}</label>
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; void submit(val(e, 'token')).then(() => f.reset()); }}>
        <label>{t('Code')}<input name="token" required autoComplete="off" /></label><button className="btn">{t('Check')}</button>
        {canScan() && !cam && <button type="button" className="btn secondary" onClick={() => setCam(true)}>{t('Scan with camera')}</button>}
      </form>
      {cam && <Scanner onCode={(c) => void submit(c)} onClose={() => setCam(false)} />}
      <ul className="plain" aria-live="polite">{log.map((l) => <li key={l.id} className={l.ok ? undefined : 'muted'}>{l.ok ? '✓' : '✕'} {l.text}</li>)}</ul>
    </>
  );
}

/** Front office: visitors in and out, who may collect a child, QR check-in, early leave, and the day's numbers. */
export function GateScreen() {
  const inside = useApi<{ visitors: { id: string; name: string; purpose: string; badgeNo: string | null; inAt: string; host: string | null }[] }>('/gate/visitors?open=1');
  const early = useApi<{ requests: { id: string; learner: string; requestedBy: string; reason: string; leaveOn: string; leaveAt: string; state: string }[] }>('/gate/early-leave');
  const report = useApi<{ day: string; visitors: number; stillInside: number; pickups: number; scans: number; cardScans?: number; earlyLeaveApproved: number }>('/gate/report');
  const learners = useApi<{ learners: { id: string; name: string }[] }>('/learners');
  const [lid, setLid] = useState('');
  const pickup = useApi<{ authorised: { id: string; personName: string; relationship: string; phone: string | null; validTo: string | null }[] }>(lid ? `/learners/${lid}/pickup` : null);
  const [card, setCard] = useState<{ name: string; serial: number; studentId: string | null; institution: string; class: string | null; token: string } | null>(null);
  const act = useAction();
  const post = (path: string, body: object, ok: string, after: () => void) => act.run(async () => { await api('POST', path, body); after(); return ok; });
  return (
    <>
      <PageHead title="Gate" sub="Visitors, pickup, early leave and QR check-in." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {report.data && <ul className="cards"><li className="card static"><b>{t('Today')}</b><span>{t('{visitors} visitors, {stillInside} still inside', { visitors: report.data.visitors, stillInside: report.data.stillInside })}</span><span>{t('{pickups} pickups,', { pickups: report.data.pickups })}{' '}{report.data.scans + (report.data.cardScans ?? 0)}{' '}{t('QR scans, {earlyLeaveApproved} early leaves approved', { earlyLeaveApproved: report.data.earlyLeaveApproved })}</span></li></ul>}
      <ScanDesk onDone={report.reload} />
      <h2>{t('Visitors inside')}</h2>
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; void post('/gate/visitors', { name: val(e, 'name'), purpose: val(e, 'purpose'), badgeNo: val(e, 'badge') || undefined, phone: val(e, 'phone') || undefined }, 'Signed in.', () => { f.reset(); inside.reload(); report.reload(); }); }}>
        <label>{t('Name')}<input name="name" required minLength={2} /></label><label>{t('Purpose')}<input name="purpose" required minLength={2} /></label><label>{t('Phone')}<input name="phone" type="tel" /></label><label>{t('Badge')}<input name="badge" maxLength={20} /></label><button className="btn">{t('Sign in')}</button></form>
      {inside.loading && !inside.data ? <Loading /> : !inside.data?.visitors.length ? <Empty title={t('Nobody is signed in')} /> : <ul className="plain">{inside.data.visitors.map((v) => <li key={v.id}><b>{v.name}</b> {v.badgeNo ? t('badge {badgeNo}', { badgeNo: v.badgeNo }) : ''}{' '}{t('· {purpose} · since {date}', { purpose: v.purpose, date: fmtTime(v.inAt) })} <button className="link" onClick={() => post(`/gate/visitors/${v.id}/out`, {}, 'Signed out.', () => { inside.reload(); report.reload(); })}>{t('Sign out')}</button></li>)}</ul>}
      <h2>{t('Who may collect a child')}</h2>
      <label>{t('Learner')}<select value={lid} onChange={(e) => setLid(e.target.value)}><option value="">{t('Choose…')}</option>{learners.data?.learners.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      {lid && <>
        {!pickup.data?.authorised.length ? <Empty title={t('Nobody is authorised yet')} hint={t('Authorise a named person below. Restricted people are refused.')} /> : <ul className="plain">{pickup.data.authorised.map((a) => (
          <li key={a.id}><b>{a.personName}</b> ({a.relationship}){a.validTo ? t(' until {validTo}', { validTo: a.validTo }) : ''}
            <button className="btn secondary" onClick={() => post('/gate/pickups', { learnerId: lid, authorisationId: a.id }, `Released to ${a.personName}.`, report.reload)}>{t('Release to this person')}</button>
            <button className="link" onClick={async () => { const reason = await promptDialog('Why is this authorisation withdrawn?', 'Reason', 'Withdraw'); if (reason) void post(`/pickup/${a.id}/revoke`, { reason }, 'Withdrawn.', pickup.reload); }}>{t('Withdraw')}</button></li>))}</ul>}
        <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; void post(`/learners/${lid}/pickup`, { personName: val(e, 'name'), relationship: val(e, 'rel'), phone: val(e, 'phone') || undefined, validTo: val(e, 'to') || undefined }, 'Authorised.', () => { f.reset(); pickup.reload(); }); }}>
          <label>{t('Name')}<input name="name" required minLength={2} /></label><label>{t('Relationship')}<input name="rel" required /></label><label>{t('Phone')}<input name="phone" type="tel" /></label><label>{t('Until (optional)')}<input name="to" type="date" /></label><button className="btn secondary">{t('Authorise')}</button></form></>}
      <h2>{t('ID cards')}</h2>
      <p className="muted">{t('Pick a learner above, then issue a card. A new card cancels the old one, so a lost card stops working. Scan cards in the box at the top to check someone in.')}</p>
      {lid && <button className="btn secondary" disabled={act.busy} onClick={() => act.run(async () => { setCard(await api('POST', `/learners/${lid}/id-card`, {})); return t('Card issued. Any earlier card no longer works.'); })}>{t('Issue ID card')}</button>}
      {card && (<article className="paper id-card" aria-label={t('ID card for {name}', { name: card.name })}><header><h3>{card.institution}</h3></header>
        <p><b>{card.name}</b></p><p className="muted">{card.class ?? t('No class')}{card.studentId ? t(' · ID {studentId}', { studentId: card.studentId }) : ''}{' '}{t('· Card {serial}', { serial: card.serial })}</p>
        <Qr value={card.token} label={t('ID card code for {name}', { name: card.name })} size={160} /><button className="btn secondary" onClick={() => window.print()}>{t('Print')}</button></article>)}
      <h2>{t('Early leave requests')}</h2>
      {!early.data?.requests.length ? <Empty title={t('No requests')} /> : <table className="table"><thead><tr><th>{t('Learner')}</th><th>{t('When')}</th><th>{t('Reason')}</th><th>{t('From')}</th><th>{t('State')}</th><th><span className="sr">{t('Actions')}</span></th></tr></thead><tbody>{early.data.requests.map((r) => (
        <tr key={r.id}><td>{r.learner}</td><td>{r.leaveOn} {r.leaveAt}</td><td>{r.reason}</td><td>{r.requestedBy}</td><td>{r.state}</td>
          <td>{r.state === 'requested' && <><button className="btn secondary" onClick={() => post(`/gate/early-leave/${r.id}/decide`, { decision: 'approved' }, 'Approved.', early.reload)}>{t('Approve')}</button> <button className="btn secondary" onClick={() => post(`/gate/early-leave/${r.id}/decide`, { decision: 'rejected' }, 'Rejected.', early.reload)}>{t('Reject')}</button></>}</td></tr>))}</tbody></table>}
    </>
  );
}

/** Family: a short-lived check-in code that refreshes itself, and an early-leave request. */
export function GuardianGate() {
  const kids = useApi<{ learners: { id: string; name: string }[] }>('/guardian/learners');
  const [lid, setLid] = useState('');
  const [tok, setTok] = useState<{ token: string; expiresInSeconds: number } | null>(null);
  const [left, setLeft] = useState(0);
  const act = useAction();
  const id = lid || kids.data?.learners[0]?.id || '';
  const card = useApi<{ issued: boolean; name?: string; institution?: string; class?: string | null; studentId?: string | null; serial?: number; token?: string }>(id ? `/guardian/id-card/${id}` : null);
  useEffect(() => {
    if (!id) return; let off = false; let t: ReturnType<typeof setTimeout>;
    const load = () => api<{ token: string; expiresInSeconds: number }>('GET', `/guardian/qr/${id}`).then((r) => { if (off) return; setTok(r); setLeft(r.expiresInSeconds); t = setTimeout(load, (r.expiresInSeconds - 10) * 1000); }, () => {});
    load(); return () => { off = true; clearTimeout(t); };
  }, [id]);
  useEffect(() => { if (!left) return; const t = setTimeout(() => setLeft(left - 1), 1000); return () => clearTimeout(t); }, [left]);
  if (kids.loading && !kids.data) return <Loading />;
  return (
    <>
      <PageHead title="School gate" sub="Show this code at the gate. It works once and expires in two minutes." />
      {kids.data && kids.data.learners.length > 1 && <label>{t('Child')}<select value={id} onChange={(e) => { setTok(null); setLid(e.target.value); }}>{kids.data.learners.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
      {tok ? <div><Qr value={tok.token} label={t('Check-in code for the school gate')} /><p className="muted">{t('Refreshes automatically.')}{' '}{left > 0 ? t('{left} seconds left on this code.', { left }) : t('Refreshing…')}</p><details><summary>{t('Code as text')}</summary><code className="mail">{tok.token}</code></details></div> : <Loading />}
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {card.data?.issued === false && <><h2>{t('ID card')}</h2><p className="muted">{t('No ID card has been issued for this child yet. Ask the school office.')}</p></>}
      {card.data?.issued && card.data.token && <><h2>{t('ID card')}</h2><div className="card static"><b>{card.data.name}</b><span className="muted">{card.data.institution}{card.data.class ? `, ${card.data.class}` : ''}{card.data.studentId ? t(', ID {studentId}', { studentId: card.data.studentId }) : ''}{t(', card no. {serial}', { serial: card.data.serial })}</span><Qr value={card.data.token} label={t('ID card code. For identification at the gate, not for check-in.')} /></div></>}
      {card.error && <p className="muted">{card.error}</p>}
      <h2>{t('Your child\'s own sign-in')}</h2>
      <p className="muted">{t('If the school gave your child a sign-in, you can switch it off here at any time.')}</p>
      <button className="btn secondary" disabled={!id} onClick={async () => { if (await confirmDialog('Switch off this child’s own sign-in? Their open sessions stop at once.', 'Switch off', true)) act.run(async () => { await api('POST', `/learners/${id}/portal-revoke`); return t('Switched off.'); }); }}>{t('Switch off sign-in')}</button>
      <h2>{t('Ask for early leave')}</h2>
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', '/guardian/early-leave', { learnerId: id, reason: val(e, 'reason'), leaveOn: val(e, 'on'), leaveAt: val(e, 'at') }); f.reset(); return t('Requested. The school will confirm.'); }); }}>
        <label>{t('Day')}<input name="on" type="date" required /></label><label>{t('Time')}<input name="at" type="time" required /></label><label>{t('Reason')}<input name="reason" required minLength={3} maxLength={200} /></label><button className="btn" disabled={act.busy || !id}>{t('Ask')}</button></form>
    </>
  );
}
