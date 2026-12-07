import { randomBytes } from 'node:crypto';
import { setCookie } from 'hono/cookie';
import { createSession, limiter, SESSION_DAYS, verifyPassword } from '../auth.ts';
import type { Db, Tx } from '../db.ts';
import { ApiError, SESSION_COOKIE } from '../kernel.ts';
import type { Kernel } from '../kernel.ts';
import { checkTotp, open, sha } from '../totp.ts';
import { applyBatch, KINDS, previewImport } from './imports.ts';
import type { Actor, Kind } from './imports.ts';
import { makeKeyGuard } from './integrations.ts';
import type { KeyInfo } from './integrations.ts';
import { bad, dayOrToday, email, str } from '../validate.ts';

const q1 = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
/** JSON rows to the CSV the import pipeline already validates, so the API and the file upload share one set of rules. */
const toRows = (head: string[], rows: unknown[][]) => [head.join(','), ...rows.map((r) => r.map(q1).join(','))].join('\n');
const clean = (v: unknown, field: string, max = 120) => { if (v == null || v === '') return ''; if (typeof v !== 'string') throw bad(`${field} must be text`); return v.trim().slice(0, max).replace(/[;|]/g, ','); };
const many = (v: unknown, field: string): string[] => v == null ? [] : (Array.isArray(v) ? v : [v]).map((x) => clean(x, field)).filter(Boolean);
const people = (v: unknown): { email: string; name: string }[] => v == null ? [] : (Array.isArray(v) ? v : [v]).map((g: any) => ({ email: email(typeof g === 'string' ? g : g?.email), name: clean(typeof g === 'string' ? '' : g?.name, 'name') }));
const MAX_ROWS = 500;

export function publicApiModule(k: Kernel, db: Db) {
  const withKey = makeKeyGuard(db);
  const loginLimit = limiter(db, 'pub-login', 10, 15 * 60_000), mailLimit = limiter(db, 'pub-mail', 30, 15 * 60_000);   // per address and email, and per email alone so a spread-out guesser is still slowed
  const base = (c: import('hono').Context) => `${c.req.header('x-forwarded-proto')?.split(',')[0]?.trim() ?? new URL(c.req.url).protocol.replace(':', '')}://${c.req.header('host') ?? 'localhost'}`;

  const actor = (q: Tx, t: string, key: KeyInfo): Actor => ({
    q, p: { tenantId: t, userId: key.createdBy, roles: ['owner'] as never },
    audit: (action, entity, id, meta = {}) => q.query('insert into audit_events (tenant_id, actor_id, action, entity, entity_id, meta) values ($1,$2,$3,$4,$5,$6)', [t, key.createdBy, action, entity ?? null, id ?? null, { ...meta, apiKey: key.id }]),
  });
  /** Validate and apply rows in one step. Any problem fails the whole call and nothing is created. */
  async function bulk(q: Tx, t: string, key: KeyInfo, kind: Kind, csv: string, dryRun = false) {
    if (kind === 'staff' || kind === 'fees') { if (!key.scopes.includes('admin')) throw new ApiError(403, 'forbidden', `Importing ${kind} needs a key with the admin scope`); }
    if (kind === 'learner_accounts' && !key.scopes.includes('admin') && !key.scopes.includes('learner-accounts:write')) throw new ApiError(403, 'forbidden', 'Student sign-ins need a key with the learner-accounts:write scope');
    const a = actor(q, t, key);
    const pre = await previewImport(a, kind, csv);
    if (pre.issues.length) throw new ApiError(400, 'invalid_rows', `${pre.issues.length} problem${pre.issues.length === 1 ? '' : 's'} found. Nothing was created.`, { issues: pre.issues.slice(0, 100) });
    if (dryRun) return { dryRun: true, rows: pre.rows, summary: pre.summary, waiting: pre.waiting };
    const r = await applyBatch(a, pre.batchId);
    return { rows: pre.rows, created: r.created, newAccounts: r.newAccounts, summary: pre.summary, waiting: pre.waiting, batchId: pre.batchId };
  }
  const list = async (b: Record<string, unknown>) => { const r = Array.isArray(b.rows) ? b.rows : [b]; if (!r.length || r.length > MAX_ROWS) throw bad(`Send between 1 and ${MAX_ROWS} rows`); return r as Record<string, unknown>[]; };
  const write = (scope: 'people:write' | 'learner-accounts:write', kind: Kind, summary: string, head: string[], row: (r: Record<string, unknown>) => unknown[]) =>
    k.pub('post', `/public/${kind === 'learner_accounts' ? 'learner-accounts' : kind}`, summary, async ({ c, ip, body }) => {
      const b = await body(), rows = await list(b), csv = toRows(head, rows.map(row));
      return c.json(await withKey(c, ip, scope, (q, t, key) => bulk(q, t, key, kind, csv, c.req.query('dryRun') === '1')), 201);
    });

  k.pub('get', '/public/key', 'Which school this key belongs to and what it may do', async ({ c, ip }) => withKey(c, ip, null, async (q, t, key) => ({
    school: (await q.query('select name, timezone, currency from tenants where id = $1', [t])).rows[0], scopes: key.scopes })));

  // ---- read ----
  k.pub('get', '/public/classes', 'Classes with student counts and teachers. Needs people:read', async ({ c, ip }) => ({ classes: await withKey(c, ip, 'people:read', async (q, t) =>
    (await q.query(`select c.id, c.name, (select count(*)::int from enrollments e where e.class_id = c.id) as learners,
      coalesce((select array_agg(u.email order by u.email) from class_teachers ct join users u on u.id = ct.user_id where ct.class_id = c.id), '{}') as teachers from classes c where c.tenant_id = $1 order by c.name`, [t])).rows) }));
  k.pub('get', '/public/staff', 'Teachers and other staff. Needs people:read', async ({ c, ip }) => ({ staff: await withKey(c, ip, 'people:read', async (q, t) =>
    (await q.query(`select u.id, u.name, u.email, u.roles, u.active from users u where u.tenant_id = $1 and not ('guardian' = any(u.roles) or 'learner' = any(u.roles)) order by u.name limit 1000`, [t])).rows) }));
  k.pub('get', '/public/guardians', 'Parents and the students linked to them. Needs people:read', async ({ c, ip }) => ({ guardians: await withKey(c, ip, 'people:read', async (q, t) =>
    (await q.query(`select u.id, u.name, u.email, u.active, coalesce(array_agg(l.external_id order by l.external_id) filter (where l.id is not null), '{}') as "studentIds"
      from users u left join guardianships g on g.user_id = u.id left join learners l on l.id = g.learner_id where u.tenant_id = $1 and 'guardian' = any(u.roles) group by u.id order by u.name limit 1000`, [t])).rows) }));
  k.pub('get', '/public/attendance', 'Attendance by class for one day (default today). Needs attendance:read', async ({ c, ip }) => ({ classes: await withKey(c, ip, 'attendance:read', async (q, t) => {
    const tz = (await q.query('select timezone from tenants where id = $1', [t])).rows[0].timezone, day = dayOrToday(c.req.query('day'), tz);
    return (await q.query(`with latest as (select distinct on (class_id, learner_id) class_id, learner_id, status from attendance_events where tenant_id = $1 and day = $2 order by class_id, learner_id, id desc)
      select c.id, c.name, $2::text as day, (select count(*)::int from enrollments e where e.class_id = c.id) as expected,
        count(*) filter (where l.status = 'present')::int as present, count(*) filter (where l.status = 'absent')::int as absent,
        count(*) filter (where l.status = 'late')::int as late, count(*) filter (where l.status = 'excused')::int as excused
      from classes c left join latest l on l.class_id = c.id where c.tenant_id = $1 group by c.id order by c.name`, [t, day])).rows;
  }) }));

  // ---- write: one object, or { rows: [...] } up to 500 at a time. Add ?dryRun=1 to check without creating ----
  write('people:write', 'learners', 'Add students; optionally put them in classes and link their parents (missing classes and parents are created). Needs people:write', ['name', 'external_id', 'class', 'guardian_name', 'guardian_email'],
    (r) => { const g = people(r.guardians ?? (r.guardianEmail ? { email: r.guardianEmail, name: r.guardianName } : null)); return [clean(r.name, 'name'), clean(r.externalId ?? r.studentId, 'externalId', 64), many(r.classes ?? r.class, 'class').join(';'), g.map((x) => x.name).join(';'), g.map((x) => x.email).join(';')]; });
  write('people:write', 'guardians', 'Add parent accounts, optionally linked to students by student ID. Needs people:write', ['name', 'email', 'student_id'],
    (r) => [clean(r.name, 'name'), email(r.email), many(r.studentIds ?? r.studentId, 'studentId').join(';')]);
  write('people:write', 'classes', 'Add classes. Needs people:write', ['name'], (r) => [clean(r.name, 'name')]);
  write('people:write', 'links', 'Link existing students to parents (parents are created if missing). Needs people:write', ['student_id', 'guardian_email', 'guardian_name'],
    (r) => [clean(r.studentId, 'studentId', 64), email(r.guardianEmail), clean(r.guardianName, 'guardianName')]);
  write('people:write', 'enrolments', 'Put existing students into classes. Needs people:write', ['student_id', 'class'],
    (r) => [clean(r.studentId, 'studentId', 64), many(r.classes ?? r.class, 'class').join(';')]);
  write('learner-accounts:write', 'learner_accounts', 'Give students their own sign-in (student ID, email, optional date of birth). A student 13 or over gets it at once; a younger one, or one with no date of birth, is listed in `waiting` and a linked parent is asked to consent on their own screen. Needs learner-accounts:write',
    ['student_id', 'email', 'date_of_birth'], (r) => [clean(r.studentId, 'studentId', 64), email(r.email), clean(r.dateOfBirth, 'dateOfBirth', 10)]);
  k.pub('post', '/public/staff', 'Add teachers or other staff, optionally with their classes. Needs the admin scope', async ({ c, ip, body }) => {
    const rows = await list(await body()), csv = toRows(['name', 'email', 'role', 'employee_no', 'designation', 'classes'],
      rows.map((r) => [clean(r.name, 'name'), email(r.email), clean(r.role, 'role', 20) || 'teacher', clean(r.employeeNo, 'employeeNo', 40), clean(r.designation, 'designation'), many(r.classes ?? r.class, 'class').join(';')]));
    return c.json(await withKey(c, ip, 'admin', (q, t, key) => bulk(q, t, key, 'staff', csv, c.req.query('dryRun') === '1')), 201);
  });
  k.pub('post', '/public/imports', 'Upload a CSV (body is the file). ?kind=learners|guardians|classes|links|enrolments (staff and fees need admin). ?dryRun=1 only checks', async ({ c, ip }) => {
    const kind = c.req.query('kind'); if (!KINDS.includes(kind as Kind)) throw bad(`kind must be one of ${KINDS.join(', ')}`);
    const text = await c.req.text();
    return c.json(await withKey(c, ip, 'imports:write', (q, t, key) => bulk(q, t, key, kind as Kind, text, c.req.query('dryRun') === '1')), 201);
  });

  // ---- sign-in for your own website: check a password, or vouch for someone you already signed in, and send them into the app ----
  const mint = async (t: string, userId: string, keyId: string) => {
    const token = randomBytes(32).toString('base64url');
    await db.query(`insert into sso_tokens (token_hash, user_id, tenant_id, key_id, expires_at) values ($1,$2,$3,$4, now() + interval '5 minutes')`, [sha(token), userId, t, keyId]);
    return token;
  };
  const link = (c: import('hono').Context, token: string, next: unknown) => {
    const n = typeof next === 'string' && /^\/(?!\/)[\w\-./?=&%]{0,200}$/.test(next) ? next : '/';
    return `${base(c)}/api/v1/sso/consume?token=${token}${n === '/' ? '' : `&next=${encodeURIComponent(n)}`}`;
  };
  k.pub('post', '/public/auth/login', 'Check an email and password (and a two-step code if the person uses one) and return their role and a one-time link into the app. Needs auth:login', async ({ c, ip, body }) => {
    const b = await body(), mail = email(b.email), pw = str(b.password, 'password', 1, 200);
    if (!(await loginLimit(`${ip}|${mail}`)) || !(await mailLimit(mail))) throw new ApiError(429, 'rate_limited', 'Too many attempts. Wait 15 minutes.');
    return withKey(c, ip, 'auth:login', async (q, t, key) => {
      const u = (await q.query('select id, name, email, roles, pw_hash, mfa_enabled, totp_secret, totp_last_step from users where tenant_id = $1 and lower(email) = $2 and active', [t, mail])).rows[0];
      const ok = u ? await verifyPassword(pw, u.pw_hash) : await verifyPassword(pw, 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$AAAA').then(() => false);
      if (!u || !ok) throw new ApiError(401, 'bad_credentials', 'Email or password is incorrect');
      if (u.mfa_enabled) {
        const code = typeof b.code === 'string' ? b.code.replace(/\s/g, '') : '';
        if (!code) throw new ApiError(401, 'mfa_required', 'Ask for the 6-digit code from their authenticator app and send it as "code"');
        const step = /^\d{6}$/.test(code) ? checkTotp(await open(db, u.totp_secret), code, Number(u.totp_last_step)) : null;
        if (step === null) throw new ApiError(401, 'bad_code', 'That code is not valid or was already used');
        await q.query('update users set totp_last_step = $2 where id = $1 and totp_last_step < $2', [u.id, step]);
      }
      const url = b.link === false ? null : link(c, await mint(t, u.id, key.id), b.next);
      return { ok: true, user: { id: u.id, name: u.name, email: u.email, roles: u.roles }, appUrl: url, expiresInSeconds: url ? 300 : null };
    });
  });
  k.pub('post', '/public/sso/link', 'Return a one-time link (5 minutes) that signs a teacher, parent or learner into the app. Your site must have signed them in first. Needs sso:issue', async ({ c, ip, body }) => {
    const b = await body(), mail = email(b.email);
    return withKey(c, ip, 'sso:issue', async (q, t, key) => {
      const u = (await q.query('select id, name, email, roles from users where tenant_id = $1 and lower(email) = $2 and active', [t, mail])).rows[0];
      if (!u) throw new ApiError(404, 'not_found', 'No active account with that email');
      // A website that signs people in without a password must not be able to open an administrator's account.
      if (u.roles.some((r: string) => !['teacher', 'guardian', 'learner'].includes(r)) && !key.scopes.includes('admin'))
        throw new ApiError(403, 'forbidden', 'Staff and administrator accounts can only be opened with a key that has the admin scope. Use /public/auth/login to check their password instead.');
      await q.query(`insert into audit_events (tenant_id, actor_id, action, entity, entity_id, meta) values ($1,$2::uuid,'sso.link','user',$2::text,$3)`, [t, u.id, { apiKey: key.id }]);
      return { user: { id: u.id, name: u.name, email: u.email, roles: u.roles }, appUrl: link(c, await mint(t, u.id, key.id), b.next), expiresInSeconds: 300 };
    });
  });
  const NEXT_OK = /^\/(?!\/)[\w\-./?=&%]{0,200}$/;
  const html = (c: import('hono').Context, status: 200 | 400, title: string, inner: string) => {
    c.header('Cache-Control', 'no-store'); c.header('Referrer-Policy', 'no-referrer');
    return c.html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head><body><main><h1>${title}</h1>${inner}</main></body></html>`, status);
  };
  const escHtml = (v: string) => v.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  // A GET never uses the link up: mail scanners, link previews and browser prefetch only ever fetch the page. The person presses Continue, which POSTs.
  k.pub('get', '/sso/consume', 'Open a one-time sign-in link from a website: shows a Continue button (the link is used only when it is pressed)', async ({ c }) => {
    const token = c.req.query('token') ?? '', next = c.req.query('next') ?? '/';
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return c.redirect('/app/?sso=invalid', 302);
    const live = (await db.query('select 1 from sso_tokens where token_hash = $1 and used_at is null and expires_at > now()', [sha(token)])).rowCount;
    if (!live) return c.redirect('/app/?sso=expired', 302);
    return html(c, 200, 'Continue to SchoolKick', `<p>Press the button to sign in. This link works once.</p><form method="post" action="/api/v1/sso/consume"><input type="hidden" name="token" value="${escHtml(token)}"><input type="hidden" name="next" value="${escHtml(NEXT_OK.test(next) ? next : '/')}"><button type="submit" autofocus>Continue</button></form>`);
  });
  k.pub('post', '/sso/consume', 'Use a one-time sign-in link: sets the session and opens the app', async ({ c, ip }) => {
    const bounce = (why: string) => c.redirect(`/app/?sso=${why}`, 303);
    const f = await c.req.parseBody().catch(() => ({} as Record<string, unknown>));
    const token = typeof f.token === 'string' ? f.token : '';
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return bounce('invalid');
    const row = (await db.query(`update sso_tokens set used_at = now() where token_hash = $1 and used_at is null and expires_at > now() returning user_id, tenant_id`, [sha(token)])).rows[0];
    if (!row) return bounce('expired');
    const active = (await db.query('select 1 from users where id = $1 and tenant_id = $2 and active', [row.user_id, row.tenant_id])).rowCount;
    if (!active) return bounce('invalid');
    const secure = new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https';
    setCookie(c, SESSION_COOKIE, await createSession(db, row.user_id, row.tenant_id, { ip, userAgent: c.req.header('user-agent') }), { httpOnly: true, sameSite: 'Lax', path: '/', secure, maxAge: SESSION_DAYS * 86400 });
    const next = typeof f.next === 'string' ? f.next : '/';
    return c.redirect(`/app${NEXT_OK.test(next) && next !== '/' ? next : '/'}`, 303);
  });
}
