/**
 * SMS and WhatsApp through one provider-neutral webhook: SchoolKick POSTs {channel, to, text} as JSON and any 2xx reply counts as accepted.
 * Point MESSAGE_WEBHOOK_URL at your provider's HTTP API or a small relay in front of it. Without it nothing is sent.
 *
 * WhatsApp can instead go straight to Meta's Cloud API: set WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_TEMPLATE (an approved
 * template whose body is a single {{1}}; WHATSAPP_TEMPLATE_LANG defaults to en). A 2xx reply means Meta accepted it, not that it arrived.
 */
export type Channel = 'sms' | 'whatsapp';
export type Messenger = { configured: boolean; send: (channel: Channel, to: string, text: string) => Promise<void> };
export function messengerFromEnv(env: NodeJS.ProcessEnv = process.env, post: typeof fetch = fetch): Messenger {
  const url = env.MESSAGE_WEBHOOK_URL;
  const meta = env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_TEMPLATE;
  if (!url && !meta) return { configured: false, send: async () => { /* not configured */ } };
  const call = async (to: string, token: string | undefined, body: unknown) => {
    const res = await post(to, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`message provider answered ${res.status}`);
  };
  return {
    configured: true,
    send: async (channel, to, text) => {
      if (channel === 'whatsapp' && meta) {
        return call(`https://graph.facebook.com/v27.0/${encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID!)}/messages`, env.WHATSAPP_TOKEN, {
          messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template',
          // Template parameters may not contain line breaks or tabs.
          template: { name: env.WHATSAPP_TEMPLATE, language: { code: env.WHATSAPP_TEMPLATE_LANG || 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: text.replace(/\s+/g, ' ').trim() }] }] },
        });
      }
      if (!url) throw new Error(`no provider is set up for ${channel}`);
      return call(url, env.MESSAGE_WEBHOOK_TOKEN, { channel, to, text });
    },
  };
}
