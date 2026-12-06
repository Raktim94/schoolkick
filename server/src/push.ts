import * as webpush from 'web-push';

/** Browser push. Configure with VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (a mailto: or https: contact). Generate keys with `npx web-push generate-vapid-keys`. Without them nothing is pushed. */
export type PushSub = { endpoint: string; p256dh: string; auth: string };
/** `gone` means the browser says the subscription no longer exists, so the row can be deleted. */
export type Pusher = { configured: boolean; publicKey: string | null; send: (sub: PushSub, payload: { title: string; body: string; url: string }) => Promise<{ gone: boolean }> };

export function pusherFromEnv(env: NodeJS.ProcessEnv = process.env): Pusher {
  const pub = env.VAPID_PUBLIC_KEY, priv = env.VAPID_PRIVATE_KEY, subject = env.VAPID_SUBJECT;
  if (!pub || !priv || !subject) return { configured: false, publicKey: null, send: async () => ({ gone: false }) };
  const details = { subject, publicKey: pub, privateKey: priv };
  return {
    configured: true, publicKey: pub,
    send: async (s, payload) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { vapidDetails: details, TTL: 86_400, timeout: 10_000 });
        return { gone: false };
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) return { gone: true };
        throw e;
      }
    },
  };
}
