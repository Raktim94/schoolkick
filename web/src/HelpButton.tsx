import { Dialog, DialogTrigger, Heading, Modal, ModalOverlay, Button } from 'react-aria-components';
import { helpFor, wikiUrl } from './help';
import { t } from './i18n';

export function HelpButton({ path, title }: { path: string; title: string }) {
  const e = helpFor(path);
  if (!e) return null;
  return (
    <DialogTrigger key={path}>
      <Button className="btn secondary help-btn">{t('Help')}</Button>
      <ModalOverlay isDismissable className="dlg-back drawer">
        <Modal className="dlg">
          <Dialog className="dlg-body">{({ close }) => (<>
            <Heading slot="title">{t(title)}</Heading>
            <ol lang="en" dir="ltr">{e.steps.map((s) => <li key={s}>{s}</li>)}</ol>
            <p><a href={wikiUrl(e)} target="_blank" rel="noreferrer">{t('Read more')}</a></p>
            <p className="dlg-actions"><button type="button" className="btn" onClick={close}>{t('Close')}</button></p>
          </>)}</Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  );
}
