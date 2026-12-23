import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { helpFor } from './help';
import { t } from './i18n';

export const loadHelp = () => import('./HelpDrawer');
const HelpDrawer = lazy(() => loadHelp().then((m) => ({ default: m.HelpDrawer })));

/** The videos record staff screens, so families and students get the written steps only. */
export function HelpButton({ path, title, videos }: { path: string; title: string; videos: boolean }) {
  const [open, setOpen] = useState(false), button = useRef<HTMLButtonElement>(null);
  useEffect(() => setOpen(false), [path]);
  const entry = helpFor(path);
  if (!entry) return null;
  return (
    <>
      <button type="button" ref={button} className="btn secondary help-btn" aria-haspopup="dialog" onClick={() => setOpen(true)}>{t('Help')}</button>
      {open && <Suspense fallback={null}><HelpDrawer entry={videos ? entry : { ...entry, video: undefined }} title={title} onClose={() => { setOpen(false); requestAnimationFrame(() => button.current?.focus()); }} /></Suspense>}
    </>
  );
}
