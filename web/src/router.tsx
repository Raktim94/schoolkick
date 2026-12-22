import { useEffect, useState } from 'react';
import type { AnchorHTMLAttributes, MouseEvent } from 'react';

import { t } from './i18n';
import { confirmDialog } from './dialogs';
import { saved, unsaved } from './unsaved';

const BASE = '/app';
const strip = (p: string) => (p.startsWith(BASE) ? p.slice(BASE.length) : p) || '/';

/** Path inside the app, e.g. "/classes/abc". Real URLs (History API) so every screen is linkable. */
export function usePath(): string {
  const [path, setPath] = useState(() => strip(location.pathname));
  useEffect(() => {
    const on = () => setPath(strip(location.pathname));
    addEventListener('popstate', on);
    return () => removeEventListener('popstate', on);
  }, []);
  return path.replace(/\/$/, '') || '/';
}

// Each history entry carries its position, so Back or Forward over unsaved typing can be put back exactly where it was.
const pos = () => (history.state as { i?: number } | null)?.i ?? 0;
let here = 0, restoring: (() => void) | null = null;
if (typeof window !== 'undefined') {
  history.replaceState({ i: pos() }, '');
  here = pos();
  // Registered before any screen's listener, so a blocked move never reaches them.
  addEventListener('popstate', (e) => {
    if (!e.isTrusted) return;
    if (restoring) { e.stopImmediatePropagation(); const then = restoring; restoring = null; then(); return; }
    const delta = pos() - here;
    if (!delta || !unsaved()) { here = pos(); return; }
    e.stopImmediatePropagation();
    restoring = () => { void ask().then((yes) => { if (yes) { saved(); history.go(delta); } }); };
    history.go(-delta);
  });
}

const ask = () => confirmDialog(t('You typed something that is not saved. Leave this page?'), t('Leave'), true);

/** Runs `go` at once, or only after the person agrees to lose what they typed. */
export function ifSafe(go: () => void) {
  if (!unsaved()) return go();
  void ask().then((yes) => { if (yes) { saved(); go(); } });
}

export function navigate(to: string, replace = false) {
  const go = () => {
    here = replace ? pos() : pos() + 1;
    history[replace ? 'replaceState' : 'pushState']({ i: here }, '', BASE + (to === '/' ? '' : to));
    dispatchEvent(new PopStateEvent('popstate'));
    window.scrollTo(0, 0);
    document.getElementById('main')?.focus({ preventScroll: true });
  };
  if (replace) go(); else ifSafe(go);
}

export function Link({ to, onClick, ...rest }: { to: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    navigate(to);
  };
  return <a {...rest} href={BASE + (to === '/' ? '' : to)} onClick={go} />;
}
