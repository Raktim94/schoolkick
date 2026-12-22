import { useSyncExternalStore } from 'react';
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import { t } from './i18n';

/* Confirm and short-text questions in the app's own dialog (focus trapped, Escape closes, focus returns), instead of the browser's boxes. */
type Ask = { message: string; input?: string; confirm: string; danger?: boolean; resolve: (v: string | null) => void };
let open: Ask | null = null;
const subs = new Set<() => void>();
const set = (v: Ask | null) => { open = v; subs.forEach((f) => f()); };
const ask = (q: Omit<Ask, 'resolve'>) => new Promise<string | null>((resolve) => { open?.resolve(null); set({ ...q, resolve }); });
export const confirmDialog = async (message: string, confirm = 'Continue', danger = false) => (await ask({ message, confirm, danger })) !== null;
/** Returns the trimmed text, or null if the person cancelled. The field is required. */
export const promptDialog = (message: string, input: string, confirm = 'Save') => ask({ message, input, confirm });

export function DialogHost() {
  const q = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => open);
  if (!q) return null;
  const done = (v: string | null) => { q.resolve(v); set(null); };
  return (
    <ModalOverlay isOpen onOpenChange={(o) => { if (!o) done(null); }} className="dlg-back">
      <Modal className="dlg">
        <Dialog role={q.danger ? 'alertdialog' : 'dialog'} className="dlg-body">
          <Heading slot="title">{t(q.message)}</Heading>
          <form onSubmit={(e) => { e.preventDefault(); const v = (e.currentTarget.elements.namedItem('v') as HTMLInputElement | null)?.value.trim(); if (q.input && !v) return; done(v ?? ''); }}>
            {q.input && <label>{t(q.input)}<input name="v" required autoFocus maxLength={500} /></label>}
            <p className="dlg-actions">
              <button type="button" className="btn secondary" autoFocus={!q.input} onClick={() => done(null)}>{t('Cancel')}</button>
              <button className="btn">{t(q.confirm)}</button>
            </p>
          </form>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
