import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { t } from './i18n';
import { MessagingForm } from './Messaging';
import { Empty, fmtTime, Loading, PageHead, Status, useAction, useApi } from './ui';

/** "Chrome on Windows" rather than the raw browser string. */
const device = (ua: string | null) => {
  const browser = /Edg\//.test(ua ?? '') ? 'Edge' : /OPR\//.test(ua ?? '') ? 'Opera' : /Firefox\//.test(ua ?? '') ? 'Firefox' : /Chrome\//.test(ua ?? '') ? 'Chrome' : /Safari\//.test(ua ?? '') ? 'Safari' : '';
  const system = /Android/.test(ua ?? '') ? 'Android' : /iPhone|iPad/.test(ua ?? '') ? 'iOS' : /Windows/.test(ua ?? '') ? 'Windows' : /Mac OS/.test(ua ?? '') ? 'macOS' : /Linux/.test(ua ?? '') ? 'Linux' : '';
  return [browser, system].filter(Boolean).join(' on ') || 'Unknown device';
};
type Sess = { id: string; ip: string | null; userAgent: string | null; createdAt: string; lastSeen: string; current: boolean };
const field = (e: FormEvent, n: string) => ((e.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement | null)?.value ?? '';

const b64 = (v: string) => { const p = '='.repeat((4 - (v.length % 4)) % 4), r = atob((v + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, (c) => c.charCodeAt(0)); };

/** Browser push: shown only when the server has push keys and this browser supports it. The notice itself never carries learner data. */
function PushToggle() {
  const info = useApi<{ available: boolean; publicKey: string | null; subscriptions: number }>('/me/push');
  const act = useAction();
  const [here, setHere] = useState<boolean | null>(null);
  const supported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  useEffect(() => { if (!supported) return; navigator.serviceWorker.getRegistration('/app/').then((r) => r?.pushManager.getSubscription()).then((s) => setHere(!!s), () => setHere(false)); }, [supported, info.data]);
  if (!supported || !info.data?.available) return null;
  const on = async () => {
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked for this site in the browser settings.');
    const reg = (await navigator.serviceWorker.getRegistration('/app/')) ?? (await navigator.serviceWorker.ready);
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(info.data!.publicKey!) }));
    await api('POST', '/me/push', sub.toJSON());
    info.reload(); return t('Notifications are on for this browser.');
  };
  const off = async () => {
    const reg = await navigator.serviceWorker.getRegistration('/app/'), sub = await reg?.pushManager.getSubscription();
    if (sub) { await api('POST', '/me/push/unsubscribe', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
    info.reload(); return t('Notifications are off for this browser.');
  };
  return (
    <div className="stack">
      <button type="button" className="btn" disabled={act.busy} aria-pressed={!!here} onClick={() => act.run(here ? off : on)}>{here ? t('Turn off notifications on this browser') : t('Turn on notifications on this browser')}</button>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
    </div>
  );
}

function Notifications() {
  const prefs = useApi<{ emailEnabled: boolean; quietStart: string | null; quietEnd: string | null }>('/me/notification-preferences');
  const act = useAction();
  if (!prefs.data) return <Loading />;
  const d = prefs.data;
  return (
    <form className="stack" key={JSON.stringify(d)} onSubmit={(e) => { e.preventDefault(); const emailEnabled = (e.currentTarget.elements.namedItem('on') as HTMLInputElement).checked; const quietStart = field(e, 'qs'), quietEnd = field(e, 'qe'); act.run(async () => { await api('PUT', '/me/notification-preferences', { emailEnabled, quietStart: quietStart || null, quietEnd: quietEnd || null }); prefs.reload(); return t('Saved.'); }); }}>
      <label className="inline"><input name="on" type="checkbox" defaultChecked={d.emailEnabled} />{' '}{t('Email me about attendance, fees and results')}</label>
      <label>{t('No emails from (school time)')}<input name="qs" type="time" defaultValue={d.quietStart ?? ''} /></label>
      <label>{t('Until')}<input name="qe" type="time" defaultValue={d.quietEnd ?? ''} /></label>
      <button className="btn" disabled={act.busy}>{t('Save')}</button>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <PushToggle />
    </form>
  );
}

export function Security({ mfaEnabled, setupRequired, onChanged }: { mfaEnabled: boolean; setupRequired: boolean; onChanged: () => void }) {
  const sessions = useApi<{ sessions: Sess[] }>('/auth/sessions');
  const pw = useAction(), sess = useAction(), mfa = useAction();
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);

  return (
    <section aria-labelledby="sec-h">
      <PageHead title="Security" sub="Your password, two-step sign-in and signed-in devices." />
      {setupRequired && <Status kind="error">{t('Your role needs two-step sign-in. Turn it on below to continue.')}</Status>}

      <h2>{t('Two-step sign-in')}</h2>
      {codes ? (
        <div role="status">
          <p><b>{t('Save these recovery codes now.')}</b>{' '}{t('Each works once if you lose your phone. They will not be shown again.')}</p>
          <pre className="codes">{codes.join('\n')}</pre>
          <button className="btn" onClick={() => { setCodes(null); onChanged(); }}>{t('I have saved them')}</button>
        </div>
      ) : mfaEnabled ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget; const password = field(e, 'password'), code = field(e, 'code'); mfa.run(async () => { await api('POST', '/auth/mfa/disable', { password, code }); f.reset(); onChanged(); return t('Two-step sign-in is off.'); }); }}>
          <p>{t('Two-step sign-in is')}{' '}<b>{t('on')}</b>{t('. To turn it off, confirm your password and a current code (or a recovery code).')}</p>
          <label>{t('Password')}<input name="password" type="password" required autoComplete="current-password" /></label>
          <label>{t('Code')}<input name="code" required inputMode="numeric" autoComplete="one-time-code" /></label>
          <button className="btn secondary" disabled={mfa.busy}>{t('Turn off')}</button>
        </form>
      ) : setup ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); const code = field(e, 'code'); mfa.run(async () => { const r = await api<{ recoveryCodes: string[] }>('POST', '/auth/mfa/confirm', { code }); setCodes(r.recoveryCodes); setSetup(null); }); }}>
          <p>{t('Add this key to an authenticator app (Google Authenticator, Aegis, 1Password, and similar), then enter the 6-digit code it shows.')}</p>
          <p><code className="secret">{setup.secret}</code> <a className="link" href={setup.otpauthUri}>{t('Open in an authenticator app')}</a></p>
          <label>{t('6-digit code')}<input name="code" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" /></label>
          <button className="btn" disabled={mfa.busy}>{t('Turn on')}</button>
        </form>
      ) : (
        <p><button className="btn" disabled={mfa.busy} onClick={() => mfa.run(async () => { setSetup(await api('POST', '/auth/mfa/begin')); })}>{t('Set up two-step sign-in')}</button></p>
      )}
      {mfa.msg && <Status kind={mfa.msg.kind}>{mfa.msg.text}</Status>}

      <h2>{t('Change password')}</h2>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget; const current = field(e, 'current'), next = field(e, 'next'); pw.run(async () => { await api('POST', '/auth/password/change', { current, next }); f.reset(); sessions.reload(); return t('Password changed. Your other devices were signed out.'); }); }}>
        <label>{t('Current password')}<input name="current" type="password" required autoComplete="current-password" /></label>
        <label>{t('New password (at least 10 characters)')}<input name="next" type="password" required minLength={10} autoComplete="new-password" /></label>
        <button className="btn" disabled={pw.busy}>{t('Change password')}</button>
      </form>
      {pw.msg && <Status kind={pw.msg.kind}>{pw.msg.text}</Status>}

      <h2>{t('Notifications')}</h2>
      <Notifications />
      <h2>{t('SMS or WhatsApp')}</h2>
      <MessagingForm />

      <h2>{t('Signed-in devices')}</h2>
      {sessions.loading && !sessions.data ? <Loading /> : !sessions.data?.sessions.length ? <Empty title={t('No other sessions')} /> : (
        <ul className="rows">
          {sessions.data.sessions.map((s) => (
            <li key={s.id}>
              <div className="grow"><b>{device(s.userAgent)}{s.current && t(' (this device)')}</b><span className="muted">{s.ip ?? t('unknown address')}{' '}{t('· last active {date}', { date: fmtTime(s.lastSeen) })}</span></div>
              {!s.current && <button className="btn secondary" disabled={sess.busy} onClick={() => sess.run(async () => { await api('POST', `/auth/sessions/${s.id}/revoke`); sessions.reload(); return t('Device signed out.'); })}>{t('Sign out')}</button>}
            </li>
          ))}
        </ul>
      )}
      <button className="btn secondary" disabled={sess.busy} onClick={() => sess.run(async () => { await api('POST', '/auth/sessions/revoke-all'); onChanged(); })}>{t('Sign out everywhere')}</button>
      {sess.msg && <Status kind={sess.msg.kind}>{sess.msg.text}</Status>}
    </section>
  );
}
