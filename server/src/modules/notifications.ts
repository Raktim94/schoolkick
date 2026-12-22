import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import type { Messenger } from '../messenger.ts';
import { queueFeeReminders } from './fees.ts';
import { enqueueForGuardians, render, TEMPLATES } from '../notify.ts';
import type { Template } from '../notify.ts';
import type { Pusher } from '../push.ts';
import { bad, str, todayIn, uuid } from '../validate.ts';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const PHONE = /^\+[1-9][0-9]{7,14}$/;
/** Save or remove one person's SMS / WhatsApp number. Recording it needs a note of how they agreed. */
async function setChannel(x: Ctx, userId: string, note: string) {
  const b = await x.body();
  if (!b.channel) {
    await x.q.query('delete from contact_channels where user_id = $1 and tenant_id = $2', [userId, x.p.tenantId]);
    await x.audit('notification.channel_off', 'user', userId);
    return { channel: null, phone: null };
  }
  const phone = String(b.phone ?? '').replace(/[\s()-]/g, '');
  if (b.channel !== 'sms' && b.channel !== 'whatsapp') throw bad('channel must be sms or whatsapp');
  if (!PHONE.test(phone)) throw bad('phone must include the country code, for example +919800000000');
  await x.q.query(`insert into contact_channels (user_id, tenant_id, channel, phone, consent_note, recorded_by) values ($1,$2,$3,$4,$5,$6)
    on conflict (user_id) do update set channel = $3, phone = $4, consent_note = $5, recorded_by = $6, updated_at = now()`,
    [userId, x.p.tenantId, b.channel, phone, note || str(b.consentNote, 'consentNote', 3, 200), x.p.userId]);
  await x.audit('notification.channel_set', 'user', userId, { channel: b.channel });
  return { channel: b.channel, phone };
}
const channelOf = async (x: Ctx, userId: string) => (await x.q.query('select channel, phone from contact_channels where user_id = $1 and tenant_id = $2', [userId, x.p.tenantId])).rows[0] ?? { channel: null, phone: null };

export function notificationsModule(k: Kernel, siteUrl: string, pusher?: Pusher, messenger?: Messenger) {
  k.secure('get', '/me/messaging', [], 'My SMS or WhatsApp number for notices', async (x) => ({ ...(await channelOf(x, x.p.userId)), available: !!messenger?.configured }));
  k.secure('put', '/me/messaging', [], 'Set or remove my SMS or WhatsApp number', async (x) => setChannel(x, x.p.userId, 'Entered by the person themselves'));
  const guardian = async (x: Ctx) => {
    const id = uuid(x.param('id'), 'id');
    if (!(await x.q.query(`select 1 from users where id = $1 and tenant_id = $2 and 'guardian' = any(roles) and active`, [id, x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'No active guardian account with that id');
    return id;
  };
  k.secure('get', '/users/:id/messaging', ['owner', 'registrar'], 'A family’s SMS or WhatsApp number', async (x) => ({ ...(await channelOf(x, await guardian(x))), available: !!messenger?.configured }));
  k.secure('put', '/users/:id/messaging', ['owner', 'registrar'], 'Record a guardian’s SMS or WhatsApp number, with how they agreed', async (x) => setChannel(x, await guardian(x), ''));
  k.secure('get', '/notifications', ['owner', 'registrar', 'finance'], 'Delivery status of notifications (no message bodies)', async ({ q, p, qs }) => {
    const st = qs('status');
    const rows = (await q.query(
      `select n.id, n.template, n.status, n.attempts, n.last_error as "lastError", n.skipped_reason as "skippedReason", n.created_at as "createdAt", n.sent_at as "sentAt", u.name as recipient, l.name as learner
         from notifications n join users u on u.id = n.recipient_user_id left join learners l on l.id = n.learner_id
        where n.tenant_id = $1 and ($2::text is null or n.status = $2) order by n.created_at desc limit 200`, [p.tenantId, st ?? null])).rows;
    const counts = (await q.query('select status, count(*)::int as n from notifications where tenant_id = $1 group by status', [p.tenantId])).rows;
    return { counts: Object.fromEntries(counts.map((r) => [r.status, r.n])), notifications: rows };
  });
  k.secure('post', '/notifications/:id/retry', ['owner', 'registrar', 'finance'], 'Retry a notification that failed permanently', async ({ q, p, param, audit }) => {
    const r = await q.query(`update notifications set status = 'pending', attempts = 0, next_attempt_at = now() where id::text = $1 and tenant_id = $2 and status = 'dead' returning id`, [param('id'), p.tenantId]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'No failed notification with that id');
    await audit('notification.retry', 'notification', param('id'));
    return { ok: true };
  });
  k.secure('get', '/notifications/templates', ['owner', 'registrar', 'finance'], 'Preview exactly what each email says', async ({ p, q }) => {
    const inst = (await q.query('select name from tenants where id = $1', [p.tenantId])).rows[0].name;
    return { templates: (Object.keys(TEMPLATES) as Template[]).map((t) => ({ template: t, ...render(t, inst, siteUrl) })) };
  });
  k.secure('get', '/me/notification-preferences', [], 'My notification preferences', async ({ q, p }) => {
    const r = (await q.query('select email_enabled as "emailEnabled", quiet_start::text as "quietStart", quiet_end::text as "quietEnd" from notification_prefs where user_id = $1', [p.userId])).rows[0];
    return { emailEnabled: r?.emailEnabled ?? true, quietStart: r?.quietStart?.slice(0, 5) ?? null, quietEnd: r?.quietEnd?.slice(0, 5) ?? null };
  });
  k.secure('put', '/me/notification-preferences', [], 'Set my notification preferences and quiet hours (school time)', async ({ q, p, body, audit }) => {
    const b = await body(), qsv = b.quietStart ? String(b.quietStart) : null, qev = b.quietEnd ? String(b.quietEnd) : null;
    if ((qsv && !HHMM.test(qsv)) || (qev && !HHMM.test(qev)) || (!!qsv !== !!qev)) throw bad('quietStart and quietEnd must both be HH:MM, or both empty');
    await q.query(`insert into notification_prefs (user_id, tenant_id, email_enabled, quiet_start, quiet_end) values ($1,$2,$3,$4,$5)
                   on conflict (user_id) do update set email_enabled = $3, quiet_start = $4, quiet_end = $5`, [p.userId, p.tenantId, b.emailEnabled !== false, qsv, qev]);
    await audit('notification.prefs', 'user', p.userId);
    return { ok: true };
  });
  // Web push: the browser registers itself; the server only stores what it needs to send a generic notice.
  k.secure('get', '/me/push', [], 'Whether web push is available and whether this account has a browser subscribed', async ({ q, p }) => {
    const n = (await q.query('select count(*)::int as n from push_subscriptions where user_id = $1', [p.userId])).rows[0].n;
    return { available: !!pusher?.configured, publicKey: pusher?.publicKey ?? null, subscriptions: n };
  });
  k.secure('post', '/me/push', [], 'Subscribe this browser to push notices', async ({ q, p, body, audit }) => {
    if (!pusher?.configured) throw new ApiError(409, 'push_unavailable', 'Web push is not set up on this server');
    const b = await body(), keys = (b.keys ?? {}) as Record<string, unknown>;
    const endpoint = typeof b.endpoint === 'string' ? b.endpoint : '', p256dh = typeof keys.p256dh === 'string' ? keys.p256dh : '', auth = typeof keys.auth === 'string' ? keys.auth : '';
    if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || p256dh.length < 20 || p256dh.length > 200 || auth.length < 8 || auth.length > 100) throw bad('A valid push subscription is required');
    const n = (await q.query('select count(*)::int as n from push_subscriptions where user_id = $1 and endpoint <> $2', [p.userId, endpoint])).rows[0].n;
    if (n >= 10) throw new ApiError(409, 'too_many', 'This account already has 10 browsers subscribed');
    await q.query(`insert into push_subscriptions (tenant_id, user_id, endpoint, p256dh, auth) values ($1,$2,$3,$4,$5)
                   on conflict (endpoint) do update set p256dh = $4, auth = $5 where push_subscriptions.user_id = $2`, [p.tenantId, p.userId, endpoint, p256dh, auth]);
    await audit('notification.push_subscribe', 'user', p.userId);
    return { ok: true };
  });
  k.secure('post', '/me/push/unsubscribe', [], 'Unsubscribe this browser (or every browser if no endpoint is given)', async ({ q, p, body, audit }) => {
    const b = await body().catch(() => ({} as Record<string, unknown>));
    await q.query('delete from push_subscriptions where user_id = $1 and ($2::text is null or endpoint = $2)', [p.userId, typeof b.endpoint === 'string' ? b.endpoint : null]);
    await audit('notification.push_unsubscribe', 'user', p.userId);
    return { ok: true };
  });
  // Fee reminders: only for unpaid, past-due invoices; one reminder per invoice per day however often this is pressed.
  k.secure('post', '/notifications/fee-reminders', ['owner', 'finance'], 'Queue reminders for overdue invoices to linked guardians', async ({ q, p, audit }) => {
    const result = await queueFeeReminders(q, p.tenantId, todayIn(p.timezone));
    await audit('notification.fee_reminders', 'tenant', p.tenantId, result);
    return result;
  });
  // Automatic reminders (both off until the owner switches them on). Messages go through the normal queue.
  k.secure('get', '/automations', ['owner'], 'Automatic reminders switched on for this school', async ({ q, p }) =>
    (await q.query('select auto_fee_reminders as "feeReminders", auto_attendance_nudge as "attendanceNudge" from tenants where id = $1', [p.tenantId])).rows[0]);
  k.secure('put', '/automations', ['owner'], 'Switch automatic fee reminders and attendance reminders on or off', async ({ q, p, body, audit }) => {
    const b = await body();
    for (const f of ['feeReminders', 'attendanceNudge']) if (b[f] !== undefined && typeof b[f] !== 'boolean') throw bad(`${f} must be true or false`);
    await q.query('update tenants set auto_fee_reminders = coalesce($2, auto_fee_reminders), auto_attendance_nudge = coalesce($3, auto_attendance_nudge) where id = $1',
      [p.tenantId, typeof b.feeReminders === 'boolean' ? b.feeReminders : null, typeof b.attendanceNudge === 'boolean' ? b.attendanceNudge : null]);
    await audit('settings.automations', 'tenant', p.tenantId, { feeReminders: b.feeReminders, attendanceNudge: b.attendanceNudge });
    return (await q.query('select auto_fee_reminders as "feeReminders", auto_attendance_nudge as "attendanceNudge" from tenants where id = $1', [p.tenantId])).rows[0];
  });
}
