/**
 * SMS and WhatsApp through one provider-neutral webhook: SchoolKick POSTs {channel, to, text} as JSON and any 2xx reply counts as accepted.
 * Point MESSAGE_WEBHOOK_URL at your provider's HTTP API or a small relay in front of it. Without it nothing is sent.
 */
export type Channel = 'sms' | 'whatsapp';
export type Messenger = { configured: boolean; send: (channel: Channel, to: string, text: string) => Promise<void> };
export function messengerFromEnv(env: NodeJS.ProcessEnv = process.env, post: typeof fetch = fetch): Messenger {
  const url = env.MESSAGE_WEBHOOK_URL;
  if (!url) return { configured: false, send: async () => { /* not configured */ } };
  return {
    configured: true,
    send: async (channel, to, text) => {
      const res = await post(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { 'content-type': 'application/json', ...(env.MESSAGE_WEBHOOK_TOKEN ? { authorization: `Bearer ${env.MESSAGE_WEBHOOK_TOKEN}` } : {}) }, body: JSON.stringify({ channel, to, text }) });
      if (!res.ok) throw new Error(`message provider answered ${res.status}`);
    },
  };
}
