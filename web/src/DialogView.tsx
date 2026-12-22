import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import type { Ask } from './dialogs';
import { t } from './i18n';

export function DialogView({ q, done }: { q: Ask; done: (v: string | null) => void }) {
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
