import { t } from './i18n';
import type { FormEvent } from 'react';
import { api } from './api';
import { Status, useAction, useApi } from './ui';

type Ch = { channel: string | null; phone: string | null; available: boolean };
const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement | null)?.value ?? '';

/** One person's SMS or WhatsApp number. `userId` set: the office records it for a family, with how they agreed. */
export function MessagingForm({ userId }: { userId?: string }) {
  const path = userId ? `/users/${userId}/messaging` : '/me/messaging';
  const d = useApi<Ch>(path);
  const act = useAction();
  if (!d.data) return null;
  return (
    <form className="row" key={`${path}${d.data.channel}${d.data.phone}`} onSubmit={(e) => { e.preventDefault(); const channel = val(e, 'channel'), phone = val(e, 'phone'), consentNote = val(e, 'note'); act.run(async () => { await api('PUT', path, { channel: channel || null, phone, consentNote }); d.reload(); return channel ? t('Saved.') : t('Phone messages are off.'); }); }}>
      <label>{t('Also send notices by')}<select name="channel" defaultValue={d.data.channel ?? ''}><option value="">{t('No phone messages')}</option><option value="sms">{t('SMS')}</option><option value="whatsapp">{t('WhatsApp')}</option></select></label>
      <label>{t('Phone with country code')}<input name="phone" type="tel" defaultValue={d.data.phone ?? ''} placeholder="+919800000000" /></label>
      {userId && <label>{t('How did they agree?')}<input name="note" maxLength={200} placeholder={t('Signed admission form')} /></label>}
      <button className="btn secondary" disabled={act.busy}>{t('Save')}</button>
      {!d.data.available && <p className="muted">{t('No message provider is set up on this server yet, so nothing is sent by phone.')}</p>}
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
    </form>
  );
}
