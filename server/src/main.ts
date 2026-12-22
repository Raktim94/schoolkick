import { serve } from '@hono/node-server';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.ts';
import { connect, migrate } from './db.ts';
import { deliverDue } from './notify.ts';
import { publishDueAnnouncements } from './modules/announcements.ts';
import { sendDueReportReminders } from './modules/reports.ts';
import { notifyConsentParents } from './modules/learnerconsent.ts';
import { deliverWebhooks } from './modules/integrations.ts';
import { runScheduledErase } from './modules/datarights.ts';
import { purgeExpiredRecycle } from './modules/recycle.ts';
import { runAutoFeeReminders } from './modules/fees.ts';
import { runAttendanceNudges } from './modules/nudges.ts';
import { mountWeb } from './web.ts';

const log = (o: object) => console.log(JSON.stringify({ level: 'info', ...o }));
const port = Number(process.env.PORT ?? 3847);
const db = connect(process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/campus');
log({ msg: 'migrations', applied: await migrate(db) });

const app = buildApp(db, { demo: process.env.DEMO_MODE === '1', signup: process.env.ALLOW_SIGNUP === 'open' ? 'open' : process.env.ALLOW_SIGNUP === '0' ? 'closed' : 'first', log: true, hstsMaxAge: Number(process.env.HSTS_MAX_AGE) || 0,
  trustProxy: process.env.TRUST_PROXY !== '0', requireStaffMfa: process.env.REQUIRE_STAFF_MFA === '1', siteUrl: process.env.SITE_URL ?? `http://localhost:${port}`,
  // Online payment stays off unless a webhook secret is set. PAYMENTS_SANDBOX=1 enables the fake test provider (no real money).
  payments: { webhookSecret: process.env.PAYMENT_WEBHOOK_SECRET, sandbox: process.env.PAYMENTS_SANDBOX === '1', siteUrl: process.env.SITE_URL ?? `http://localhost:${port}` } });
mountWeb(app, {
  siteUrl: (process.env.SITE_URL ?? `http://localhost:${port}`).replace(/\/$/, ''),
  repoUrl: (process.env.REPO_URL ?? 'https://github.com/Raktim94/schoolkick').replace(/\/$/, ''),
  appDir: process.env.WEB_DIR ?? fileURLToPath(new URL('../../web/dist', import.meta.url)),
  demoUrl: process.env.DEMO_URL?.replace(/\/$/, ''), noindex: process.env.DEMO_MODE === '1',
});
// Notification worker: delivers queued emails with retries. Safe if two processes run (rows are locked).
const siteUrlEnv = process.env.SITE_URL ?? `http://localhost:${port}`;
const worker = setInterval(() => deliverDue(db, app.mailer, siteUrlEnv, new Date(), 25, app.pusher, app.messenger).then((r) => (r.sent || r.failed) && log({ msg: 'notifications', ...r }), (e) => console.error(JSON.stringify({ level: 'error', msg: 'notification worker', err: String(e.message) }))), 30_000);
worker.unref();
const scheduler = setInterval(() => publishDueAnnouncements(db).catch((e) => console.error(JSON.stringify({ level: 'error', msg: 'scheduled notices failed', err: String(e.message).slice(0, 200) }))), 30_000);
scheduler.unref();
const eraser = setInterval(() => runScheduledErase(db).then((n) => n && log({ msg: 'scheduled erase', schools: n }), (e) => console.error(JSON.stringify({ level: 'error', msg: 'scheduled erase failed', err: String(e.message).slice(0, 200) }))), 3_600_000);
eraser.unref();
// Recycle bin retention: items older than 30 days are purged (hourly check).
const recycler = setInterval(() => purgeExpiredRecycle(db).then((n) => n && log({ msg: 'recycle purge', items: n }), (e) => console.error(JSON.stringify({ level: 'error', msg: 'recycle purge failed', err: String(e.message).slice(0, 200) }))), 3_600_000);
recycler.unref();
const feeReminders = setInterval(() => runAutoFeeReminders(db).then((n) => n && log({ msg: 'auto fee reminders', schools: n })), 3_600_000);
feeReminders.unref();
const nudges = setInterval(() => runAttendanceNudges(db).then((n) => n && log({ msg: 'attendance nudges', schools: n }), (e) => console.error(JSON.stringify({ level: 'error', msg: 'attendance nudges failed', err: String(e.message).slice(0, 200) }))), 3_600_000);
nudges.unref();
const reportTimer = setInterval(() => sendDueReportReminders(db).catch((e) => console.error(JSON.stringify({ level: 'error', msg: 'report reminders', err: String(e.message).slice(0, 200) }))), 3_600_000);
reportTimer.unref();
const consentMail = setInterval(() => notifyConsentParents(db, app.mailer, siteUrlEnv).then((r) => (r.parents || r.failed) && log({ msg: 'consent emails', ...r }), (e) => console.error(JSON.stringify({ level: 'error', msg: 'consent emails', err: String(e.message).slice(0, 200) }))), 30_000);
consentMail.unref();
const hooks = setInterval(() => deliverWebhooks(db).catch((e) => console.error(JSON.stringify({ level: 'error', msg: 'webhook worker', err: String(e.message).slice(0, 200) }))), 30_000);
hooks.unref();
// Public demo: DEMO_SEED=1 fills an empty database with one fictional US school before the server starts listening.
if (process.env.DEMO_SEED === '1') {
  const { seedDemo } = await import('./demoseed.ts');
  const seeded = await seedDemo(app, async () => !!(await db.query('select 1 from tenants limit 1')).rowCount);
  log({ msg: 'demo seed', seeded });
}
// Marketing-site mode: SITE_ONLY=1 with DEMO_URL set makes this host a pure website. /app goes to the demo host, the API is closed.
const siteOnly = process.env.SITE_ONLY === '1' && !!process.env.DEMO_URL;
const demoUrl = (process.env.DEMO_URL ?? '').replace(/\/$/, '');
const fetchHandler: typeof app.fetch = siteOnly
  ? (req, ...rest) => {
      const u = new URL(req.url);
      if (/^\/mcp$/.test(u.pathname)) return new Response(JSON.stringify({ error: 'not_found', message: `This site only describes SchoolKick. Point your agent at ${demoUrl}/mcp` }), { status: 404, headers: { 'content-type': 'application/json' } });
      if (/^\/app(\/|$)/.test(u.pathname)) return Response.redirect(demoUrl + u.pathname + u.search, 302);
      if (/^\/api(\/|$)/.test(u.pathname) && u.pathname !== '/api/v1/openapi.json') return new Response(JSON.stringify({ error: 'not_found', message: `This site only describes SchoolKick. The running app is at ${demoUrl}/app/` }), { status: 404, headers: { 'content-type': 'application/json' } });
      return app.fetch(req, ...rest);
    }
  : app.fetch;
const server = serve({ fetch: fetchHandler, port });
log({ msg: 'listening', port });
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => server.close(() => db.end().then(() => process.exit(0))));
