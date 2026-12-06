import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { Qr } from './Qr';
import { Empty, fmtTime, Loading, PageHead, Status, useAction, useApi } from './ui';

const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;

/** Front office: visitors in and out, who may collect a child, QR check-in, early leave, and the day's numbers. */
export function GateScreen() {
  const inside = useApi<{ visitors: { id: string; name: string; purpose: string; badgeNo: string | null; inAt: string; host: string | null }[] }>('/gate/visitors?open=1');
  const early = useApi<{ requests: { id: string; learner: string; requestedBy: string; reason: string; leaveOn: string; leaveAt: string; state: string }[] }>('/gate/early-leave');
  const report = useApi<{ day: string; visitors: number; stillInside: number; pickups: number; scans: number; earlyLeaveApproved: number }>('/gate/report');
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
      {report.data && <ul className="cards"><li className="card static"><b>Today</b><span>{report.data.visitors} visitors, {report.data.stillInside} still inside</span><span>{report.data.pickups} pickups, {report.data.scans} QR check-ins, {report.data.earlyLeaveApproved} early leaves approved</span></li></ul>}
      <h2>QR check-in</h2>
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { const r = await api<{ learner: string; markedPresent: boolean }>('POST', '/gate/scan', { token: val(e, 'token').trim() }); f.reset(); report.reload(); return `${r.learner}: ${r.markedPresent ? 'marked present' : 'already marked today'}.`; }); }}>
        <label>Code from the family’s phone<input name="token" required autoComplete="off" /></label><button className="btn">Check in</button></form>
      <h2>Visitors inside</h2>
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; void post('/gate/visitors', { name: val(e, 'name'), purpose: val(e, 'purpose'), badgeNo: val(e, 'badge') || undefined, phone: val(e, 'phone') || undefined }, 'Signed in.', () => { f.reset(); inside.reload(); report.reload(); }); }}>
        <label>Name<input name="name" required minLength={2} /></label><label>Purpose<input name="purpose" required minLength={2} /></label><label>Phone<input name="phone" type="tel" /></label><label>Badge<input name="badge" maxLength={20} /></label><button className="btn">Sign in</button></form>
      {inside.loading && !inside.data ? <Loading /> : !inside.data?.visitors.length ? <Empty title="Nobody is signed in" /> : <ul className="plain">{inside.data.visitors.map((v) => <li key={v.id}><b>{v.name}</b> {v.badgeNo ? `badge ${v.badgeNo}` : ''} · {v.purpose} · since {fmtTime(v.inAt)} <button className="link" onClick={() => post(`/gate/visitors/${v.id}/out`, {}, 'Signed out.', () => { inside.reload(); report.reload(); })}>Sign out</button></li>)}</ul>}
      <h2>Who may collect a child</h2>
      <label>Learner<select value={lid} onChange={(e) => setLid(e.target.value)}><option value="">Choose…</option>{learners.data?.learners.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      {lid && <>
        {!pickup.data?.authorised.length ? <Empty title="Nobody is authorised yet" hint="Authorise a named person below. Restricted people are refused." /> : <ul className="plain">{pickup.data.authorised.map((a) => (
          <li key={a.id}><b>{a.personName}</b> ({a.relationship}){a.validTo ? ` until ${a.validTo}` : ''}
            <button className="btn secondary" onClick={() => post('/gate/pickups', { learnerId: lid, authorisationId: a.id }, `Released to ${a.personName}.`, report.reload)}>Release to this person</button>
            <button className="link" onClick={() => { const reason = prompt('Why is this authorisation withdrawn?'); if (reason) void post(`/pickup/${a.id}/revoke`, { reason }, 'Withdrawn.', pickup.reload); }}>Withdraw</button></li>))}</ul>}
        <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; void post(`/learners/${lid}/pickup`, { personName: val(e, 'name'), relationship: val(e, 'rel'), phone: val(e, 'phone') || undefined, validTo: val(e, 'to') || undefined }, 'Authorised.', () => { f.reset(); pickup.reload(); }); }}>
          <label>Name<input name="name" required minLength={2} /></label><label>Relationship<input name="rel" required /></label><label>Phone<input name="phone" type="tel" /></label><label>Until (optional)<input name="to" type="date" /></label><button className="btn secondary">Authorise</button></form></>}
      <h2>ID cards</h2>
      <p className="muted">Pick a learner above, then issue a card. A new card cancels the old one, so a lost card stops working.</p>
      {lid && <button className="btn secondary" disabled={act.busy} onClick={() => act.run(async () => { setCard(await api('POST', `/learners/${lid}/id-card`, {})); return 'Card issued. Any earlier card no longer works.'; })}>Issue ID card</button>}
      {card && (<article className="paper id-card" aria-label={`ID card for ${card.name}`}><header><h3>{card.institution}</h3></header>
        <p><b>{card.name}</b></p><p className="muted">{card.class ?? 'No class'}{card.studentId ? ` · ID ${card.studentId}` : ''} · Card {card.serial}</p>
        <Qr value={card.token} label={`ID card code for ${card.name}`} size={160} /><button className="btn secondary" onClick={() => window.print()}>Print</button></article>)}
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { const r = await api<{ valid: boolean; learner: string; class: string | null }>('POST', '/gate/verify-card', { token: val(e, 'token').trim() }); f.reset(); return `${r.valid ? 'Genuine card' : 'Learner has left'}: ${r.learner}${r.class ? `, ${r.class}` : ''}. Compare the face with the person in front of you.`; }); }}>
        <label>Code from an ID card<input name="token" required autoComplete="off" /></label><button className="btn">Check card</button></form>
      <h2>Early leave requests</h2>
      {!early.data?.requests.length ? <Empty title="No requests" /> : <table className="table"><thead><tr><th>Learner</th><th>When</th><th>Reason</th><th>From</th><th>State</th><th /></tr></thead><tbody>{early.data.requests.map((r) => (
        <tr key={r.id}><td>{r.learner}</td><td>{r.leaveOn} {r.leaveAt}</td><td>{r.reason}</td><td>{r.requestedBy}</td><td>{r.state}</td>
          <td>{r.state === 'requested' && <><button className="btn secondary" onClick={() => post(`/gate/early-leave/${r.id}/decide`, { decision: 'approved' }, 'Approved.', early.reload)}>Approve</button> <button className="btn secondary" onClick={() => post(`/gate/early-leave/${r.id}/decide`, { decision: 'rejected' }, 'Rejected.', early.reload)}>Reject</button></>}</td></tr>))}</tbody></table>}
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
  const card = useApi<{ name: string; institution: string; class: string | null; studentId: string | null; serial: number; token: string }>(id ? `/guardian/id-card/${id}` : null);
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
      {kids.data && kids.data.learners.length > 1 && <label>Child<select value={id} onChange={(e) => { setTok(null); setLid(e.target.value); }}>{kids.data.learners.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
      {tok ? <div><Qr value={tok.token} label="Check-in code for the school gate" /><p className="muted">Refreshes automatically. {left > 0 ? `${left} seconds left on this code.` : 'Refreshing…'}</p><details><summary>Code as text</summary><code className="mail">{tok.token}</code></details></div> : <Loading />}
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {card.data && <><h2>ID card</h2><div className="card static"><b>{card.data.name}</b><span className="muted">{card.data.institution}{card.data.class ? `, ${card.data.class}` : ''}{card.data.studentId ? `, ID ${card.data.studentId}` : ''}, card no. {card.data.serial}</span><Qr value={card.data.token} label="ID card code. For identification at the gate, not for check-in." /></div></>}
      {card.error && <p className="muted">{card.error}</p>}
      <h2>Your child's own sign-in</h2>
      <p className="muted">If the school gave your child a sign-in, you can switch it off here at any time.</p>
      <button className="btn secondary" disabled={!id} onClick={() => { if (confirm('Switch off this child’s own sign-in? Their open sessions stop at once.')) act.run(async () => { await api('POST', `/learners/${id}/portal-revoke`); return 'Switched off.'; }); }}>Switch off sign-in</button>
      <h2>Ask for early leave</h2>
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', '/guardian/early-leave', { learnerId: id, reason: val(e, 'reason'), leaveOn: val(e, 'on'), leaveAt: val(e, 'at') }); f.reset(); return 'Requested. The school will confirm.'; }); }}>
        <label>Day<input name="on" type="date" required /></label><label>Time<input name="at" type="time" required /></label><label>Reason<input name="reason" required minLength={3} maxLength={200} /></label><button className="btn" disabled={act.busy || !id}>Ask</button></form>
    </>
  );
}
