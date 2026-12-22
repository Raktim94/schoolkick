import { t, localeTag } from './i18n';
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { api } from './api';
import { Skeleton } from '@/components/base/skeleton/skeleton';

/**
 * Load JSON from the API. State is tied to the path it was requested for: a response for a superseded path
 * (or after unmount) is ignored, and data for a different path is never returned. A reload of the same path
 * keeps the previous data on screen (no layout jump) and surfaces a failed refresh as `error` next to it.
 */
// Which loads on the current screen have failed. A failed load must never look like "nothing here": the shell shows one
// banner with a retry, and Empty says the page could not be loaded instead of claiming there is no data.
const failed = new Set<string>(); const failSubs = new Set<() => void>();
const setFailed = (id: string, on: boolean) => { if (on === failed.has(id)) return; if (on) failed.add(id); else failed.delete(id); failSubs.forEach((f) => f()); };
export const useLoadFailed = () => useSyncExternalStore((f) => { failSubs.add(f); return () => failSubs.delete(f); }, () => failed.size > 0);

export function useApi<T>(path: string | null) {
  const hook = useId();
  type S = { path: string | null; data?: T; error?: string; loading: boolean };
  const [state, set] = useState<S>({ path, loading: !!path });
  const gen = useRef(0);
  const load = useCallback(() => {
    const my = ++gen.current;
    if (!path) { setFailed(hook, false); set({ path, loading: false }); return; }
    set((s) => ({ path, data: s.path === path ? s.data : undefined, loading: true }));
    api<T>('GET', path).then(
      (data) => { if (gen.current === my) { setFailed(hook, false); set({ path, data, loading: false }); } },
      (e) => { if (gen.current === my) { setFailed(hook, true); set((s) => ({ path, data: s.path === path ? s.data : undefined, error: e.message, loading: false })); } },
    );
  }, [path, hook]);
  useEffect(() => { load(); return () => { gen.current++; setFailed(hook, false); }; }, [load, hook]);
  // Until the effect has run for a new path, never expose the previous path's state.
  const cur = state.path === path ? state : { path, loading: !!path } as S;
  return { data: cur.data, error: cur.error, loading: cur.loading, reload: load };
}

export const Status = ({ kind, children }: { kind: 'ok' | 'error' | 'info'; children: ReactNode }) => (
  <p className={`status ${kind}`} role={kind === 'error' ? 'alert' : 'status'}><b>{kind === 'ok' ? t('Done. ') : kind === 'error' ? t('Problem. ') : ''}</b>{typeof children === 'string' ? t(children) : children}</p>
);
export const Empty = ({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) => {
  // If something on this screen failed to load, "nothing here" may be untrue. Say so instead.
  if (useLoadFailed()) return <div className="empty"><b>{t('This could not be loaded')}</b><p>{t('Your data is safe. Use Try again at the top of the page.')}</p></div>;
  return <div className="empty"><b>{t(title)}</b>{hint && <p>{t(hint)}</p>}{children}</div>;
};
export const Loading = () => (
  <div role="status" aria-live="polite" className="grid gap-3 max-w-xl"><span className="sr">{t('Loading…')}</span>
    <Skeleton className="h-6 w-1/3" /><Skeleton className="h-24 w-full" /><Skeleton className="h-24 w-full" /></div>
);
export const PageHead = ({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) => (
  <div className="page-head"><div><h1>{t(title)}</h1>{sub && <p className="muted">{t(sub)}</p>}</div>{children && <div className="page-actions">{children}</div>}</div>
);
export const Meter = ({ value, max, label }: { value: number; max: number; label: string }) => (
  <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label={label}><i style={{ width: `${max ? Math.min(100, (value / max) * 100) : 0}%` }} /></div>
);

/** Submit helper: runs fn, tracks busy and a result message. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setMsg(null);
    try {
      const t = await fn();
      if (t) setMsg({ kind: 'ok', text: t });
      dispatchEvent(new Event('sk:acted'));  // lets the next-step card look again
      return true;
    } catch (e: any) {
      setMsg({ kind: 'error', text: e.message });
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, msg, run, clear: () => setMsg(null) };
}

/** First name of the signed-in person, set once by the app shell so a screen can greet them. */
export const who = { name: '' };
export function greeting(date = new Date()) {
  const h = date.getHours(), g = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  return `${t(g)}${who.name ? `, ${who.name.split(/\s+/)[0]}` : ''}`;
}
export const fmtTime = (iso: string) => new Date(iso).toLocaleString(localeTag(), { dateStyle: 'medium', timeStyle: 'short' });

/** Comfortable by default; compact tightens controls and tables for people who work in them all day. Touch screens keep full-size targets. */
export function useDensity(): [boolean, (v: boolean) => void] {
  const [compact, set] = useState(() => { try { return localStorage.getItem('schoolkick:density') === 'compact'; } catch { return false; } });
  useEffect(() => { document.documentElement.classList.toggle('compact', compact); try { localStorage.setItem('schoolkick:density', compact ? 'compact' : 'comfortable'); } catch { /* storage unavailable */ } }, [compact]);
  return [compact, set];
}
export type Theme = 'auto' | 'light' | 'dark';
export function useTheme(): [Theme, (t: Theme) => void] {
  const [t, setT] = useState<Theme>(() => { try { return (localStorage.getItem('schoolkick:theme') as Theme) || 'auto'; } catch { return 'auto'; } });
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = t === 'dark' || (t === 'auto' && mq.matches);
      document.documentElement.classList.toggle('dark', dark);
      if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t;
    };
    apply();
    try { localStorage.setItem('schoolkick:theme', t); } catch { /* storage unavailable */ }
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [t]);
  return [t, setT];
}
