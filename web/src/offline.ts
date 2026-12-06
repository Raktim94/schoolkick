// Offline support for attendance. Unsent attendance drafts live in localStorage ("schoolkick:draft:<class>:<day>").
// They are the queue: when the connection returns they are sent in one request per class and day. The server treats a
// repeat of an already-saved mark as "unchanged" and records a different earlier mark as a correction with a reason,
// so a retry can never create a duplicate or silently overwrite a colleague's entry.
import { useEffect, useState } from 'react';
import { api } from './api';

const PREFIX = 'schoolkick:draft:', ROSTER = 'schoolkick:roster:';
type Mark = { status: string; reason: string };

export const pendingDrafts = (): { key: string; classId: string; day: string; marks: Record<string, Mark> }[] => {
  const out: ReturnType<typeof pendingDrafts> = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      if (!key.startsWith(PREFIX)) continue;
      const [classId, day] = key.slice(PREFIX.length).split(':');
      const marks = JSON.parse(localStorage.getItem(key) ?? '{}');
      if (Object.keys(marks).length) out.push({ key, classId, day, marks });
    }
  } catch { /* storage unavailable */ }
  return out;
};

/** Send every stored draft. Returns how many were sent; a draft the server refuses stays put with its error. */
export async function flushDrafts(): Promise<{ sent: number; failed: string | null }> {
  let sent = 0, conflicts = 0, failed: string | null = null;
  for (const d of pendingDrafts()) {
    try {
      const res = await api<{ corrected?: number }>('PUT', `/classes/${d.classId}/attendance`, { day: d.day, marks: Object.entries(d.marks).map(([learnerId, m]) => ({ learnerId, status: m.status, reason: m.reason.trim().length >= 3 ? m.reason.trim() : 'Entered offline, sent when the connection returned' })) });
      try { localStorage.removeItem(d.key); } catch { /* ignore */ }
      sent++; conflicts += res?.corrected ?? 0;
    } catch (e: any) { if (e.code === 'offline') return { sent, failed: null }; failed = e.message; }
  }
  if (sent) window.dispatchEvent(new Event('sk:flushed'));
  // Marks that replaced a different mark someone else recorded meanwhile are kept as audited corrections; tell the teacher.
  if (conflicts) window.dispatchEvent(new CustomEvent('sk:conflicts', { detail: conflicts }));
  return { sent, failed };
}

export function useOnline() {
  const [on, setOn] = useState(() => navigator.onLine);
  useEffect(() => { const u = () => setOn(true), d = () => setOn(false); addEventListener('online', u); addEventListener('offline', d); return () => { removeEventListener('online', u); removeEventListener('offline', d); }; }, []);
  return on;
}

/** The last roster seen for a class and day, so a teacher can still mark when the signal drops. Cleared at sign-out. */
export const cacheRoster = (classId: string, day: string, roster: unknown) => { try { localStorage.setItem(`${ROSTER}${classId}:${day}`, JSON.stringify(roster)); } catch { /* full */ } };
export const cachedRoster = <T,>(classId: string, day: string): T | null => { try { const v = localStorage.getItem(`${ROSTER}${classId}:${day}`); return v ? JSON.parse(v) : null; } catch { return null; } };
export const ME_KEY = 'schoolkick:me';
export const clearOfflineData = () => { try { for (const k of Object.keys(localStorage)) if (k.startsWith(ROSTER) || k === ME_KEY) localStorage.removeItem(k); } catch { /* ignore */ } };

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let deferred: InstallEvent | null = null;
const installListeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as InstallEvent; installListeners.forEach((f) => f()); });
  window.addEventListener('appinstalled', () => { deferred = null; installListeners.forEach((f) => f()); });
}
/** Offers the browser's install prompt when it is available; null when the app is already installed or the browser cannot install it. */
export function useInstall(): (() => Promise<void>) | null {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((n) => n + 1); installListeners.add(f); return () => { installListeners.delete(f); }; }, []);
  const e = deferred;
  return e ? async () => { await e.prompt(); await e.userChoice; deferred = null; installListeners.forEach((f) => f()); } : null;
}

/** After sign-in, keep today's roster of each of the teacher's classes on the device, so a class never opened before still works offline. */
export async function prefetchRosters(): Promise<number> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
  let n = 0;
  try {
    const { classes } = await api<{ classes: { id: string }[] }>('GET', '/classes');
    for (const c of classes.slice(0, 30)) { const r = await api<{ day: string }>('GET', `/classes/${c.id}/attendance`); cacheRoster(c.id, r.day, r); n++; }
  } catch { /* offline or not allowed: nothing to keep */ }
  return n;
}
