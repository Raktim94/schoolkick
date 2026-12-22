import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import { wikiUrl } from './help';
import type { HelpEntry } from './help';
import { t } from './i18n';

export function HelpDrawer({ entry: e, title, onClose }: { entry: HelpEntry; title: string; onClose: () => void }) {
  return (
    <ModalOverlay isOpen onOpenChange={(o) => { if (!o) onClose(); }} isDismissable className="dlg-back drawer">
      <Modal className="dlg">
        <Dialog className="dlg-body">
          <Heading slot="title">{t(title)}</Heading>
          {e.video && <video className="help-video" src={e.video} controls muted playsInline preload="metadata" aria-label={t('Short video for this screen')} />}
          <ol>{e.steps.map((s) => <li key={s}>{t(s)}</li>)}</ol>
          <p><a href={wikiUrl(e)} target="_blank" rel="noreferrer">{t('Read more')}</a></p>
          <p className="dlg-actions"><button type="button" className="btn" autoFocus onClick={onClose}>{t('Close')}</button></p>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
