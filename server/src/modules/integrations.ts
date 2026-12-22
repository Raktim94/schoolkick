import { bodyLimit } from 'hono/body-limit';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { limiter } from '../auth.ts';
import { scoped } from '../db.ts';
import type { Db, Tx } from '../db.ts';
import { ApiError, mustExist } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { isPrivateAddress, publicPost } from '../publicnet.ts';
import { bad, str, uuid } from '../validate.ts';

export const SCOPES = ['enquiries:write', 'learners:read', 'admissions:read', 'invoices:read', 'people:read', 'people:write', 'imports:write', 'attendance:read', 'auth:login', 'sso:issue', 'learner-accounts:write', 'admin'] as const;
export type Scope = (typeof SCOPES)[number];
export const SCOPE_HELP: Record<Scope, string> = {
  'enquiries:write': 'Send website enquiries into the admissions inbox',
  'learners:read': 'Read students (name and student ID)',
  'admissions:read': 'Read application counts',
  'invoices:read': 'Check whether an invoice is paid',
  'people:read': 'Read classes, teachers and parents',
  'people:write': 'Add students, parents and classes; enrol and link them',
  'imports:write': 'Upload a CSV of students, parents, classes, links or enrolments',
  'attendance:read': 'Read attendance summaries',
  'auth:login': 'Check a teacher, student or parent password for your website and hand them into the app',
  'sso:issue': 'Sign a person in to the app from your own login (not for administrators)',
  'learner-accounts:write': 'Give students their own sign-in. Students under 13 (or with no date of birth) wait for a parent to consent on their own screen',
  admin: 'Everything an owner can do. Use for AI agents and back-office scripts only',
};
export const EVENTS = ['enquiry.created', 'admission.updated', 'payment.settled'] as const;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const BACKOFF_MIN = [1, 5, 30, 120, 720];            // minutes before attempts 2..6
const MAX_ATTEMPTS = BACKOFF_MIN.length + 1;
const esc = (v: string) => v.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** Queue a signed webhook for every active endpoint that subscribed to this event. Call inside the request's transaction. Payloads carry ids, not personal details. */
export async function emitEvent(q: Tx, tenantId: string, event: (typeof EVENTS)[number], payload: Record<string, unknown>) {
  await q.query(`insert into webhook_deliveries (tenant_id, endpoint_id, event, payload) select $1, id, $2, $3 from webhook_endpoints where tenant_id = $1 and active and $2 = any(events)`, [tenantId, event, JSON.stringify(payload)]);
}

/** Webhook targets must be public HTTPS hosts, so a school cannot aim the server at its own network. */
async function checkTarget(url: string) {
  let u: URL; try { u = new URL(url); } catch { throw bad('url is not valid'); }
  if (u.protocol !== 'https:') throw bad('Webhook URLs must start with https://');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) throw bad('That address is not allowed');
  if (isIP(host)) { if (isPrivateAddress(host)) throw bad('That address is not allowed'); return; }
  const ips = await lookup(host, { all: true }).catch(() => { throw bad('That host name does not resolve'); });
  if (ips.some((a) => isPrivateAddress(a.address))) throw bad('That address is not allowed');
}

/** Deliver due webhooks with exponential backoff; after the last attempt a delivery is parked as dead for a human. */
export async function deliverWebhooks(db: Db, fetcher?: typeof fetch, now = new Date()): Promise<{ delivered: number; retried: number; dead: number }> {
  const out = { delivered: 0, retried: 0, dead: 0 };
  const c = await db.connect();
  try {
    await c.query('begin');
    const due = (await c.query(`select d.id, d.tenant_id, d.event, d.payload, d.attempts, e.url, e.secret from webhook_deliveries d join webhook_endpoints e on e.id = d.endpoint_id
      where d.status = 'pending' and d.next_attempt_at <= $1 and e.active order by d.created_at limit 20 for update of d skip locked`, [now])).rows;
    for (const d of due) {
      const body = JSON.stringify({ id: d.id, event: d.event, createdAt: now.toISOString(), data: d.payload });
      const ts = Math.floor(now.getTime() / 1000), sig = createHmac('sha256', d.secret).update(`${ts}.${body}`).digest('hex');
      let err: string | null = null;
      try {
        await checkTarget(d.url);
        const headers = { 'content-type': 'application/json', 'x-schoolkick-signature': `t=${ts},v1=${sig}`, 'x-schoolkick-event': d.event };
        const res = fetcher ? await fetcher(d.url, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(5000) }) : await publicPost(d.url, headers, body);
        if (!res.ok) err = `HTTP ${res.status}`;
      } catch (e: any) { err = String(e.message ?? e).slice(0, 200); }
      const n = d.attempts + 1;
      if (!err) { await c.query(`update webhook_deliveries set status = 'delivered', attempts = $2, last_error = null where id = $1`, [d.id, n]); out.delivered++; }
      else if (n >= MAX_ATTEMPTS) { await c.query(`update webhook_deliveries set status = 'dead', attempts = $2, last_error = $3 where id = $1`, [d.id, n, err]); out.dead++; }
      else { await c.query(`update webhook_deliveries set attempts = $2, last_error = $3, next_attempt_at = $4 where id = $1`, [d.id, n, err, new Date(now.getTime() + BACKOFF_MIN[n - 1]! * 60_000)]); out.retried++; }
    }
    await c.query('commit');
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
  return out;
}


export type KeyInfo = { id: string; createdBy: string; scopes: string[] };
/** Authenticate a request by its `sk_` key, apply the per-key and per-address limits, log the call, and run fn inside the key's tenant. A key with the `admin` scope passes every scope check. */
export function makeKeyGuard(db: Db) {
  const keyLimit = limiter(db, 'wkey', 120, 60_000), ipLimit = limiter(db, 'wip', 30, 60_000);
  return async function withKey<T>(c: import('hono').Context, ip: string, scope: Scope | null, fn: (q: Tx, tenantId: string, key: KeyInfo) => Promise<T>): Promise<T> {
    if (!c.req.header('authorization') && !(await ipLimit(`ip:${ip}`))) throw new ApiError(429, 'rate_limited', 'Too many requests');
    const m = /^Bearer (sk_[A-Za-z0-9_-]{20,})$/.exec(c.req.header('authorization') ?? '');
    if (!m) throw new ApiError(401, 'unauthenticated', 'Send your key as: Authorization: Bearer sk_…');
    const row = (await db.query('select id, tenant_id, scopes, created_by from api_keys where secret_hash = $1 and revoked_at is null', [sha(m[1]!)])).rows[0];
    if (!row) throw new ApiError(401, 'unauthenticated', 'That key is not valid');
    const log = (status: number) => scoped(db, row.tenant_id, (q) => q.query('insert into api_key_log (tenant_id, key_id, method, path, status) values ($1,$2,$3,$4,$5)', [row.tenant_id, row.id, c.req.method, c.req.path, status])).catch(() => {});
    if (!(await keyLimit(row.id))) { await log(429); throw new ApiError(429, 'rate_limited', 'This key is sending too many requests. Slow down.'); }
    if (scope && !row.scopes.includes(scope) && !row.scopes.includes('admin')) { await log(403); throw new ApiError(403, 'forbidden', `This key does not have the ${scope} scope`); }
    try {
      const res = await scoped(db, row.tenant_id, async (q) => {
        await q.query('update api_keys set last_used_at = now(), use_count = use_count + 1 where id = $1', [row.id]);
        return fn(q, row.tenant_id, { id: row.id, createdBy: row.created_by, scopes: row.scopes });
      });
      await log(200);
      return res;
    } catch (e: any) { await log(e instanceof ApiError ? e.status : 500); throw e; }
  };
}

export function integrationsModule(k: Kernel, db: Db) {
  const OWNER = ['owner'] as const, ADMIN = ['owner', 'registrar'] as const;

  // ---------- API keys (owner) ----------
  k.secure('post', '/api-keys', [...OWNER], 'Create a key limited to the scopes you choose. The secret is shown once.', async (x) => {
    const b = await x.body(), scopes: string[] = Array.isArray(b.scopes) ? b.scopes : [];
    if (!scopes.length || !scopes.every((s) => (SCOPES as readonly string[]).includes(s))) throw bad(`scopes must be a non-empty subset of ${SCOPES.join(', ')}`);
    const secret = `sk_${randomBytes(24).toString('base64url')}`;
    const r = await x.q.query('insert into api_keys (tenant_id, name, prefix, secret_hash, scopes, created_by) values ($1,$2,$3,$4,$5,$6) returning id', [x.p.tenantId, str(b.name, 'name', 2, 80), secret.slice(0, 8), sha(secret), scopes, x.p.userId]);
    await x.audit('apikey.create', 'api_key', r.rows[0].id, { scopes });
    return x.c.json({ id: r.rows[0].id, secret, scopes }, 201);
  });
  k.secure('post', '/api-keys/:id/rotate', [...OWNER], 'Replace a key’s secret (the old one stops working at once)', async (x) => {
    const secret = `sk_${randomBytes(24).toString('base64url')}`;
    const r = await x.q.query('update api_keys set secret_hash = $3, prefix = $4 where id::text = $1 and tenant_id = $2 and revoked_at is null returning id', [x.param('id'), x.p.tenantId, sha(secret), secret.slice(0, 8)]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'No active key with that id');
    await x.audit('apikey.rotate', 'api_key', r.rows[0].id);
    return { id: r.rows[0].id, secret };
  });
  k.secure('post', '/api-keys/:id/revoke', [...OWNER], 'Revoke a key', async (x) => {
    const r = await x.q.query('update api_keys set revoked_at = now() where id::text = $1 and tenant_id = $2 and revoked_at is null returning id', [x.param('id'), x.p.tenantId]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'No active key with that id');
    await x.audit('apikey.revoke', 'api_key', r.rows[0].id);
    return { ok: true };
  });
  k.secure('get', '/api-keys', [...OWNER], 'Keys (never their secrets)', async ({ q, p }) => ({
    keys: (await q.query(`select id, name, prefix, scopes, created_at as "createdAt", last_used_at as "lastUsedAt", use_count::int as uses, revoked_at is not null as revoked from api_keys where tenant_id = $1 order by created_at desc`, [p.tenantId])).rows }));
  k.secure('get', '/api-keys/:id/log', [...OWNER], 'The last 100 calls made with one key', async (x) => (await mustExist(x, 'api_keys', uuid(x.param('id'), 'id'), 'Key'), {
    calls: (await x.q.query(`select method, path, status, at from api_key_log where key_id::text = $1 and tenant_id = $2 order by id desc limit 100`, [uuid(x.param('id'), 'id'), x.p.tenantId])).rows }));

  const withKey = makeKeyGuard(db);
  k.pub('get', '/public/learners', 'Learners (id, name, student ID). Needs the learners:read scope', async ({ c, ip }) => ({
    learners: await withKey(c, ip, 'learners:read', async (q, t) => (await q.query(`select id, name, external_id as "externalId" from learners where tenant_id = $1 and not archived order by name limit 1000`, [t])).rows) }));
  k.pub('get', '/public/admissions', 'Application counts by state. Needs the admissions:read scope', async ({ c, ip }) => ({
    states: await withKey(c, ip, 'admissions:read', async (q, t) => (await q.query(`select state, count(*)::int as n from applications where tenant_id = $1 group by state order by state`, [t])).rows) }));
  k.pub('get', '/public/invoices/:number', 'Is an invoice paid? Needs the invoices:read scope', async ({ c, ip }) => ({
    invoice: await withKey(c, ip, 'invoices:read', async (q, t) => {
      const r = (await q.query(`select i.number, i.currency, i.amount_minor::float8 as "amountMinor", i.due_date::text as "dueDate",
        coalesce((select sum(p.amount_minor) from payments p where p.invoice_id = i.id and p.status = 'settled'),0)::float8 as "paidMinor" from invoices i where i.tenant_id = $1 and i.number = $2`, [t, c.req.param('number') ?? ''])).rows[0];
      if (!r) throw new ApiError(404, 'not_found', 'No such invoice');
      return r;
    }) }));
  const addEnquiry = async (q: Tx, tenantId: string, b: Record<string, unknown>, source: string) => {
    const name = str(b.name, 'name', 2, 120), mail = b.email ? str(b.email, 'email', 5, 200) : null, phone = b.phone ? str(b.phone, 'phone', 5, 30) : null;
    if (!mail && !phone) throw bad('Give an email address or a phone number so the school can reply');
    const r = await q.query('insert into enquiries (tenant_id, name, email, phone, learner_name, interest, message, source) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id',
      [tenantId, name, mail, phone, b.learnerName ? str(b.learnerName, 'learnerName', 2, 120) : null, b.interest ? str(b.interest, 'interest', 1, 120) : null, b.message ? str(b.message, 'message', 1, 1000) : null, source]);
    await emitEvent(q, tenantId, 'enquiry.created', { enquiryId: r.rows[0].id });
    return r.rows[0].id as string;
  };
  k.pub('post', '/public/enquiries', 'Create an enquiry from your website. Needs the enquiries:write scope', async ({ c, ip, body }) => {
    const b = await body();
    return c.json({ id: await withKey(c, ip, 'enquiries:write', (q, t) => addEnquiry(q, t, b, 'api')) }, 201);
  });

  // ---------- the embeddable enquiry form (spam-controlled, no key needed) ----------
  const formLimit = limiter(db, 'form', 5, 10 * 60_000);
  k.secure('post', '/enquiry-form', [...OWNER], 'Turn on the website enquiry form; returns the HTML to paste into your site', async (x) => {
    const tok = (await x.q.query(`insert into enquiry_form_settings (tenant_id, public_token) values ($1,$2) on conflict (tenant_id) do update set enabled = true returning public_token`, [x.p.tenantId, randomBytes(12).toString('base64url')])).rows[0].public_token;
    const base = (x.c.req.header('x-forwarded-proto') ?? 'https') + '://' + (x.c.req.header('host') ?? 'localhost');
    return { token: tok, html: `<form method="post" action="${base}/embed/enquiry/${tok}">\n  <input name="name" required placeholder="Your name">\n  <input name="email" type="email" placeholder="Email">\n  <input name="phone" placeholder="Phone">\n  <input name="learnerName" placeholder="Child's name">\n  <textarea name="message" placeholder="How can we help?"></textarea>\n  <input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">\n  <button>Send enquiry</button>\n</form>` };
  });
  k.secure('post', '/enquiry-form/disable', [...OWNER], 'Turn the website enquiry form off', async (x) => { await x.q.query('update enquiry_form_settings set enabled = false where tenant_id = $1', [x.p.tenantId]); return { ok: true }; });
  k.app.use('/embed/*', bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.text('Too large', 413) }));
  k.app.post('/embed/enquiry/:token', async (c) => {
    const ip = k.clientIp(c);
    const page = (t: string, m: string, s = 200) => c.html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(t)}</title></head><body><main><h1>${esc(t)}</h1><p>${esc(m)}</p></main></body></html>`, s as 200, { 'X-Robots-Tag': 'noindex, nofollow' });
    if (!(await formLimit(ip))) return page('Please wait', 'Too many enquiries from this connection. Try again in a few minutes.', 429);
    const form = await c.req.parseBody().catch(() => ({} as Record<string, unknown>)) as Record<string, string>;
    const row = (await db.query('select tenant_id from enquiry_form_settings where public_token = $1 and enabled', [c.req.param('token')])).rows[0];
    if (!row) return page('Form unavailable', 'This enquiry form is not active.', 404);
    if (form.website) return page('Thank you', 'Your enquiry was sent. The school will reply soon.');      // honeypot: bots fill the hidden field; they see success and nothing is stored
    try { await scoped(db, row.tenant_id, (q) => addEnquiry(q, row.tenant_id, form, 'form')); } catch (e: any) { if (e instanceof ApiError) return page('Please check the form', e.message, 400); throw e; }
    return page('Thank you', 'Your enquiry was sent. The school will reply soon.');
  });
  k.secure('get', '/enquiries', [...ADMIN], 'Website enquiries, newest first', async ({ q, p }) => ({
    enquiries: (await q.query(`select id, name, email, phone, learner_name as "learnerName", interest, message, source, status, created_at as "createdAt" from enquiries where tenant_id = $1 order by created_at desc limit 200`, [p.tenantId])).rows }));
  k.secure('post', '/enquiries/:id/status', [...ADMIN], 'Mark an enquiry contacted or closed', async (x) => {
    const b = await x.body();
    if (!['new', 'contacted', 'closed'].includes(String(b.status))) throw bad('status must be new, contacted or closed');
    if (!(await x.q.query('update enquiries set status = $3 where id::text = $1 and tenant_id = $2 returning id', [x.param('id'), x.p.tenantId, b.status])).rowCount) throw new ApiError(404, 'not_found', 'Enquiry not found');
    return { ok: true };
  });

  // ---------- webhooks (owner) ----------
  k.secure('post', '/webhooks', [...OWNER], 'Add a webhook endpoint (https only). The signing secret is shown once.', async (x) => {
    const b = await x.body(), events: string[] = Array.isArray(b.events) ? b.events : [];
    if (!events.length || !events.every((e) => (EVENTS as readonly string[]).includes(e))) throw bad(`events must be a non-empty subset of ${EVENTS.join(', ')}`);
    const url = str(b.url, 'url', 12, 500); await checkTarget(url);
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    const r = await x.q.query('insert into webhook_endpoints (tenant_id, url, secret, events, created_by) values ($1,$2,$3,$4,$5) returning id', [x.p.tenantId, url, secret, events, x.p.userId]);
    await x.audit('webhook.create', 'webhook', r.rows[0].id, { events });
    return x.c.json({ id: r.rows[0].id, secret }, 201);
  });
  k.secure('get', '/webhooks', [...OWNER], 'Endpoints and delivery health', async ({ q, p }) => ({
    endpoints: (await q.query(`select e.id, e.url, e.events, e.active, (select count(*)::int from webhook_deliveries d where d.endpoint_id = e.id and d.status = 'delivered') as delivered,
      (select count(*)::int from webhook_deliveries d where d.endpoint_id = e.id and d.status = 'pending') as pending, (select count(*)::int from webhook_deliveries d where d.endpoint_id = e.id and d.status = 'dead') as dead from webhook_endpoints e where e.tenant_id = $1 order by e.created_at`, [p.tenantId])).rows }));
  k.secure('get', '/webhooks/dead', [...OWNER], 'Deliveries that gave up (the dead-letter list)', async ({ q, p }) => ({
    deliveries: (await q.query(`select d.id, e.url, d.event, d.attempts, d.last_error as "lastError", d.created_at as "createdAt" from webhook_deliveries d join webhook_endpoints e on e.id = d.endpoint_id where d.tenant_id = $1 and d.status = 'dead' order by d.created_at desc limit 100`, [p.tenantId])).rows }));
  k.secure('post', '/webhooks/deliveries/:id/retry', [...OWNER], 'Try a dead delivery again', async (x) => {
    if (!(await x.q.query(`update webhook_deliveries set status = 'pending', attempts = 0, next_attempt_at = now() where id::text = $1 and tenant_id = $2 and status = 'dead' returning id`, [x.param('id'), x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'No dead delivery with that id');
    return { ok: true };
  });
  k.secure('post', '/webhooks/:id/disable', [...OWNER], 'Stop sending to an endpoint', async (x) => {
    if (!(await x.q.query('update webhook_endpoints set active = false where id::text = $1 and tenant_id = $2 returning id', [x.param('id'), x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'Endpoint not found');
    return { ok: true };
  });
}
export const sha256 = sha;
export const verifySignature = (secret: string, header: string, body: string) => {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header); if (!m) return false;
  const want = createHmac('sha256', secret).update(`${m[1]}.${body}`).digest();
  return timingSafeEqual(want, Buffer.from(m[2]!, 'hex'));
};
export type { Ctx };
