import { useSyncExternalStore } from 'react';
import { api, setOnRecycled } from './api';
import { t } from './i18n';

/*
 * Toasts: short, announced to screen readers, and never the only record of something important. An Undo toast stays about ten seconds;
 * an error toast stays until it is dismissed. Anything the server removed (it replies with a recycleId) gets an Undo toast automatically.
 */
type Toast = { id: number; kind: 'info' | 'error'; text: string; undo?: () => void };
let list: Toast[] = []; let seq = 0; const subs = new Set<() => void>();
const emit = () => { list = [...list]; subs.forEach((f) => f()); };
export const dismissToast = (id: number) => { list = list.filter((x) => x.id !== id); emit(); };
export function toast(text: string, opts: { kind?: 'info' | 'error'; undo?: () => void; ms?: number } = {}) {
  const id = ++seq, kind = opts.kind ?? 'info';
  list = [...list, { id, kind, text, undo: opts.undo }]; emit();
  if (kind !== 'error') setTimeout(() => dismissToast(id), opts.ms ?? (opts.undo ? 10_000 : 5_000));
}

setOnRecycled((what, recycleId) => toast(t('{what} was removed.', { what: what || t('It') }), {
  undo: () => {
    api('POST', `/recycle/${recycleId}/restore`).then(
      () => { toast(t('Put back.')); dispatchEvent(new Event('sk:reload')); },
      (e: { message?: string }) => toast(e?.message ?? t('Could not put it back.'), { kind: 'error' }),
    );
  },
}));

export function ToastHost() {
  const items = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => list);
  if (!items.length) return null;
  return (
    <div className="toast-host" role="region" aria-label={t('Notifications')}>
      {items.map((x) => (
        <div key={x.id} className={`toast ${x.kind}`} role={x.kind === 'error' ? 'alert' : 'status'}>
          <span>{x.text}</span>
          {x.undo && <button type="button" className="btn small secondary" onClick={() => { dismissToast(x.id); x.undo!(); }}>{t('Undo')}</button>}
          <button type="button" className="icon-btn toast-x" aria-label={t('Dismiss')} onClick={() => dismissToast(x.id)}>×</button>
        </div>))}
    </div>
  );
}
