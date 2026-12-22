import { lazy, Suspense, useSyncExternalStore } from 'react';

/* Confirm and short-text questions in the app's own dialog (focus trapped, Escape closes, focus returns), instead of the browser's boxes. */
export type Ask = { message: string; input?: string; confirm: string; danger?: boolean; resolve: (v: string | null) => void };
let open: Ask | null = null;
const subs = new Set<() => void>();
const set = (v: Ask | null) => { open = v; subs.forEach((f) => f()); };
const ask = (q: Omit<Ask, 'resolve'>) => new Promise<string | null>((resolve) => { open?.resolve(null); set({ ...q, resolve }); });
export const confirmDialog = async (message: string, confirm = 'Continue', danger = false) => (await ask({ message, confirm, danger })) !== null;
/** Returns the trimmed text, or null if the person cancelled. The field is required. */
export const promptDialog = (message: string, input: string, confirm = 'Save') => ask({ message, input, confirm });

export const loadDialogs = () => import('./DialogView');
const DialogView = lazy(() => loadDialogs().then((m) => ({ default: m.DialogView })));

export function DialogHost() {
  const q = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => open);
  if (!q) return null;
  return <Suspense fallback={null}><DialogView q={q} done={(v) => { q.resolve(v); set(null); }} /></Suspense>;
}
