import type { Kernel } from '../kernel.ts';
import type { Db } from '../db.ts';
import type { Mailer } from '../mail.ts';
import { randomBytes } from 'node:crypto';
import { createHash } from 'node:crypto';
import { ApiError } from '../kernel.ts';
import { uuid } from '../validate.ts';
import { sendInvites } from './imports.ts';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** The guided "set up your school" page: what exists, what is missing, and one button to invite everyone who has not chosen a password yet. */
export function setupModule(k: Kernel, db: Db, opts: { mailer: Mailer; siteUrl: string }) {
  const ADMIN = ['owner', 'registrar'] as const;
  k.secure('get', '/setup/status', [...ADMIN], 'What is set up so far and what is still missing', async ({ q, p }) => {
    const n = async (sql: string) => (await q.query(sql, [p.tenantId])).rows[0].n as number;
    const classes = await n(`select count(*)::int n from classes where tenant_id = $1`);
    const teachers = await n(`select count(*)::int n from users where tenant_id = $1 and active and 'teacher' = any(roles)`);
    const teachersWithoutClass = await n(`select count(*)::int n from users u where tenant_id = $1 and active and 'teacher' = any(roles) and not exists (select 1 from class_teachers ct where ct.user_id = u.id)`);
    const learners = await n(`select count(*)::int n from learners where tenant_id = $1 and not archived`);
    const learnersWithoutClass = await n(`select count(*)::int n from learners l where tenant_id = $1 and not archived and not exists (select 1 from enrollments e where e.learner_id = l.id)`);
    const learnersWithoutParent = await n(`select count(*)::int n from learners l where tenant_id = $1 and not archived and not exists (select 1 from guardianships g where g.learner_id = l.id)`);
    const parents = await n(`select count(*)::int n from users where tenant_id = $1 and active and 'guardian' = any(roles)`);
    const pending = await n(`select count(*)::int n from users where tenant_id = $1 and active and setup_pending`);
    const year = await n(`select count(*)::int n from academic_years where tenant_id = $1 and status = 'active'`);
    return {
      counts: { classes, teachers, teachersWithoutClass, learners, learnersWithoutClass, learnersWithoutParent, parents, pending, activeYear: year > 0 },
      mailConfigured: opts.mailer.configured,
      steps: [
        { id: 'classes', done: classes > 0 },
        { id: 'teachers', done: teachers > 0 && teachersWithoutClass === 0 },
        { id: 'students', done: learners > 0 && learnersWithoutClass === 0 },
        { id: 'parents', done: learners > 0 && learnersWithoutParent === 0 },
        { id: 'invite', done: classes > 0 && learners > 0 && pending === 0 },
      ],
    };
  });
  k.secure('post', '/setup/invite', ['owner'], 'Email every account that has not chosen a password a link to do so (valid 7 days)', async (x) => {
    if (!opts.mailer.configured) return { invited: 0, mailConfigured: false };
    const rows = (await x.q.query(`select id, email, name from users where tenant_id = $1 and active and setup_pending order by created_at limit 500`, [x.p.tenantId])).rows;
    const inst = (await x.q.query('select name from tenants where id = $1', [x.p.tenantId])).rows[0]?.name ?? 'Your school';
    if (rows.length) { x.after(() => sendInvites(db, opts.mailer, opts.siteUrl, inst, rows)); await x.audit('setup.invite', 'user', undefined, { count: rows.length }); }
    return { invited: rows.length, mailConfigured: true };
  });

  /** Everyone who has not chosen a password yet, with whether and when they were invited. */
  k.secure('get', '/setup/invitations', [...ADMIN], 'Who still has to choose a password, when they were invited, when the link runs out and whether the email failed', async ({ q, p }) => ({
    mailConfigured: opts.mailer.configured,
    people: (await q.query(`select id, name, email, roles[1] as role, invited_at as "invitedAt", invite_expires_at as "expiresAt", invite_error as error,
        case when invite_error is not null then 'failed' when invited_at is null then 'not_sent' when invite_expires_at < now() then 'expired' else 'sent' end as status
      from users where tenant_id = $1 and active and setup_pending order by (invite_error is null), invited_at nulls first, name limit 1000`, [p.tenantId])).rows }));
  k.secure('post', '/setup/invite/:id', ['owner'], 'Send one person a fresh link to choose a password. The mail is sent now, so a failure is reported here', async (x) => {
    if (!opts.mailer.configured) throw new ApiError(409, 'mail_off', 'This server cannot send email yet (the SMTP_URL setting). Use the printable sign-in sheet instead.');
    const u = (await x.q.query(`select id, email, name, invited_at from users where tenant_id = $1 and id = $2 and active and setup_pending`, [x.p.tenantId, uuid(x.param('id'), 'id')])).rows[0];
    if (!u) throw new ApiError(404, 'not_found', 'That person has already chosen a password, or is not here');
    if (u.invited_at && Date.now() - new Date(u.invited_at).getTime() < 60_000) throw new ApiError(429, 'too_soon', 'An invitation was sent a moment ago. Wait a minute before sending another.');
    const inst = (await x.q.query('select name from tenants where id = $1', [x.p.tenantId])).rows[0]?.name ?? 'Your school';
    await x.audit('setup.invite', 'user', u.id, { count: 1 });
    const sent = await sendInvites(db, opts.mailer, opts.siteUrl, inst, [u]);
    if (!sent) throw new ApiError(503, 'mail_failed', 'The mail server refused the message. Check the SMTP settings, or use the printable sign-in sheet.');
    return { sent: true };
  });
  /** For schools without email: a personal one-time link per person to print as a QR sign-in sheet. Anyone holding a link can set that person's password, so the sheet goes to the owner only and each link works once, for 7 days. */
  k.secure('post', '/setup/sheet', ['owner'], 'Make a link for each person who has not chosen a password, to print as a QR sign-in sheet (7 days, single use). Pass {ids} for some people only', async (x) => {
    const b = await x.body().catch(() => ({} as Record<string, unknown>));
    const ids = Array.isArray(b.ids) ? (b.ids as unknown[]).slice(0, 500).map((v) => uuid(v, 'ids')) : null;
    const rows = (await x.q.query(`select id, name, email, roles[1] as role from users where tenant_id = $1 and active and setup_pending and ($2::uuid[] is null or id = any($2::uuid[])) order by name limit 500`, [x.p.tenantId, ids])).rows;
    const base = opts.siteUrl.replace(/\/$/, '');
    const people = [] as { id: string; name: string; email: string; role: string; link: string }[];
    for (const u of rows) {
      const token = randomBytes(32).toString('base64url');
      await db.query(`insert into password_resets (token_hash, user_id, expires_at) values ($1,$2, now() + interval '7 days')`, [sha(token), u.id]);
      people.push({ id: u.id, name: u.name, email: u.email, role: u.role, link: `${base}/app/?reset=${token}` });
    }
    await x.audit('setup.sheet', 'user', undefined, { count: people.length });
    return { expiresInDays: 7, people };
  });
}
