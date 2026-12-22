import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Context } from 'hono';
import { randomBytes } from 'node:crypto';
import { createSession, destroySession, hashPassword, limiter, principalFor, SESSION_DAYS, verifyPassword } from '../auth.ts';
import type { Mailer } from '../mail.ts';
import { checkTotp, newRecoveryCodes, newSecret, open, otpauthUri, seal, sha } from '../totp.ts';
import { enterTenant, tx } from '../db.ts';
import type { Db } from '../db.ts';
import { ApiError, SESSION_COOKIE } from '../kernel.ts';
import type { Kernel } from '../kernel.ts';
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from '../demo.ts';
import { bad, currency, email, password, str } from '../validate.ts';

export function authModule(k: Kernel, db: Db, opts: { signup: 'open' | 'first' | 'closed'; mailer: Mailer; siteUrl: string; requireStaffMfa: boolean; demo?: boolean }) {
  const loginLimit = limiter(db, 'login', 10, 15 * 60_000);
  const signupLimit = limiter(db, 'signup', 5, 60 * 60_000);
  const forgotIpLimit = limiter(db, 'forgot-ip', 10, 60 * 60_000), forgotMailLimit = limiter(db, 'forgot-mail', 3, 60 * 60_000), resetLimit = limiter(db, 'reset', 10, 15 * 60_000);

  const startSession = async (c: Context, userId: string, tenantId: string, ip = 'local') => {
    const secure = new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https';
    setCookie(c, SESSION_COOKIE, await createSession(db, userId, tenantId, { ip, userAgent: c.req.header('user-agent') }), { httpOnly: true, sameSite: 'Lax', path: '/', secure, maxAge: SESSION_DAYS * 86400 });
  };

  k.pub('get', '/auth/signup', 'Whether a new institution can be created from the sign-in page', async ({ c }) => {
    const demo = opts.demo ? { title: 'Try the demo', note: `A fictional school with made-up people and dollar fees. Choose a role to fill in the sign-in; everyone shares the password ${DEMO_PASSWORD}. It resets every few hours, so never enter real information.`, password: DEMO_PASSWORD, accounts: DEMO_ACCOUNTS } : undefined;
    if (opts.signup === 'closed') return c.json({ open: false, demo });
    if (opts.signup === 'open') return c.json({ open: true, demo });
    return c.json({ open: !(await db.query('select 1 from tenants limit 1')).rowCount, demo });
  });

  k.pub('post', '/tenants', 'Create an institution and its first administrator', async ({ c, ip, body }) => {
    if (opts.signup === 'closed') throw new ApiError(403, 'signup_disabled', 'Institution sign-up is disabled');
    if (!(await signupLimit(ip))) throw new ApiError(429, 'rate_limited', 'Too many sign-ups from this address');
    const b = await body();
    const tz = typeof b.timezone === 'string' ? b.timezone : 'UTC';
    try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { throw bad('timezone is not a valid IANA zone'); }
    const cur = b.currency === undefined ? 'USD' : currency(b.currency);
    const name = str(b.institution, 'institution', 2, 120), ownerName = str(b.name, 'name', 2, 120);
    const mail = email(b.email), hash = await hashPassword(password(b.password));
    const out = await tx(db, async (q) => {
      // 'first' (the default): only the very first school on a fresh install may be created without an invitation. The lock makes two simultaneous first sign-ups safe.
      if (opts.signup === 'first') {
        await q.query('select pg_advisory_xact_lock(727275)');
        if ((await q.query('select 1 from tenants limit 1')).rowCount) throw new ApiError(403, 'signup_disabled', 'This installation already has a school. Ask its administrator to invite you.');
      }
      const t = (await q.query('insert into tenants (name, timezone, currency) values ($1,$2,$3) returning id', [name, tz, cur])).rows[0];
      const u = (await q.query(`insert into users (tenant_id, email, name, pw_hash, roles) values ($1,$2,$3,$4,'{owner}') returning id`, [t.id, mail, ownerName, hash])).rows[0];
      await enterTenant(q, t.id);
      await q.query(`insert into audit_events (tenant_id, actor_id, action, entity, entity_id) values ($1,$2,'tenant.create','tenant',$3)`, [t.id, u.id, String(t.id)]);
      return { tenantId: t.id as string, userId: u.id as string };
    });
    await startSession(c, out.userId, out.tenantId, ip);
    return c.json({ ok: true }, 201);
  });

  k.pub('post', '/auth/login', 'Sign in with email and password', async ({ c, ip, body }) => {
    const b = await body();
    const mail = email(b.email), pw = str(b.password, 'password', 1, 200);
    if (!(await loginLimit(`${ip}|${mail}`))) throw new ApiError(429, 'rate_limited', 'Too many attempts. Wait 15 minutes.');
    const { rows } = await db.query('select u.id, u.tenant_id, u.pw_hash, u.mfa_enabled, u.totp_secret, u.totp_last_step, u.mfa_recovery, t.name as institution from users u join tenants t on t.id = u.tenant_id where u.email = $1 and u.active', [mail]); // an email can exist in several institutions
    // Only accounts whose password matches are candidates, so nothing about other institutions is revealed without the password.
    const matches = [];
    for (const u of rows) if (await verifyPassword(pw, u.pw_hash)) matches.push(u);
    const wanted = typeof b.institutionId === 'string' ? b.institutionId : '';
    let u = matches[0];
    if (wanted) { u = matches.find((m) => m.tenant_id === wanted); if (!u && matches.length) throw new ApiError(401, 'bad_credentials', 'Email or password is incorrect'); }
    else if (matches.length > 1) throw new ApiError(409, 'choose_institution', 'This sign-in belongs to more than one institution. Choose one.', { institutions: matches.map((m) => ({ id: m.tenant_id, name: m.institution })) });
    if (u) {
      if (u.mfa_enabled) {
        const code = typeof b.code === 'string' ? b.code.replace(/\s/g, '') : '';
        if (!code) throw new ApiError(401, 'mfa_required', 'Enter the 6-digit code from your authenticator app');
        const step = /^\d{6}$/.test(code) ? checkTotp(await open(db, u.totp_secret), code, Number(u.totp_last_step)) : null;
        if (step !== null) await db.query('update users set totp_last_step = $2 where id = $1 and totp_last_step < $2', [u.id, step]);
        else if (!(await useRecoveryCode(u.id, u.mfa_recovery, code))) throw new ApiError(401, 'bad_code', 'That code is not valid or was already used');
      }
      await startSession(c, u.id, u.tenant_id, ip);
      return { ok: true };
    }
    if (!rows.length) await verifyPassword(pw, 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$AAAA'); // keep timing similar for unknown emails
    throw new ApiError(401, 'bad_credentials', 'Email or password is incorrect');
  });

  /** One-time recovery code: consumed atomically so it cannot be used twice. */
  const useRecoveryCode = async (userId: string, _stored: string[], code: string) => {
    const h = sha(code.toLowerCase());
    return !!(await db.query('update users set mfa_recovery = array_remove(mfa_recovery, $2) where id = $1 and $2 = any(mfa_recovery) returning id', [userId, h])).rowCount;
  };

  k.pub('post', '/auth/logout', 'End the current session', async ({ c }) => {
    const t = getCookie(c, SESSION_COOKIE);
    if (t) await destroySession(db, t);
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
  });

  // 200 with `me: null` when signed out, so the app can start without a failing request in the console.
  k.pub('get', '/session', 'Who is signed in (me is null when nobody is)', async ({ c }) => {
    const t = getCookie(c, SESSION_COOKIE);
    const p = t ? await principalFor(db, t) : null;
    if (!p) return { me: null };
    const inst = (await db.query('select name from tenants where id = $1', [p.tenantId])).rows[0];
    return { me: { name: p.name, roles: p.roles, institution: inst.name, timezone: p.timezone, currency: p.currency, mfaEnabled: p.mfaEnabled, mfaSetupRequired: opts.requireStaffMfa && !p.mfaEnabled && p.roles.some((r) => r !== 'guardian' && r !== 'teacher' && r !== 'learner') } };
  });

  // ---- password recovery: the reset link goes only to the address on the account; the response never says whether the account exists ----
  k.pub('post', '/auth/password/forgot', 'Email a single-use password reset link (always answers the same way)', async ({ ip, body }) => {
    const b = await body();
    const mail = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
    const generic = { ok: true, message: 'If that address has an account, a reset link is on its way. It expires in 30 minutes.' };
    if (!(await forgotIpLimit(ip))) throw new ApiError(429, 'rate_limited', 'Too many requests. Try again later.');
    if (!mail || !(await forgotMailLimit(mail)) || !opts.mailer.configured) return generic;
    const { rows } = await db.query('select id, name from users where email = $1 and active', [mail]);
    for (const u of rows) {
      const token = randomBytes(32).toString('base64url');
      await db.query('delete from password_resets where user_id = $1', [u.id]); // only the newest link works
      await db.query(`insert into password_resets (token_hash, user_id, expires_at) values ($1,$2, now() + interval '30 minutes')`, [sha(token), u.id]);
      await opts.mailer.send(mail, 'Reset your SchoolKick password', `Hello ${u.name},\n\nUse this link within 30 minutes to choose a new password:\n${opts.siteUrl.replace(/\/$/, '')}/app/?reset=${token}\n\nIf you did not ask for this, ignore this email; your password has not changed.`).catch((e) => console.error(JSON.stringify({ level: 'error', msg: 'reset mail failed', err: String(e.message) })));
    }
    return generic;
  });

  k.pub('post', '/auth/password/reset', 'Choose a new password with a reset token (single use; signs out every session)', async ({ ip, body }) => {
    if (!(await resetLimit(ip))) throw new ApiError(429, 'rate_limited', 'Too many attempts. Wait 15 minutes.');
    const b = await body();
    const token = str(b.token, 'token', 20, 100), hash = await hashPassword(password(b.password));
    const used = await db.query(`update password_resets set used_at = now() where token_hash = $1 and used_at is null and expires_at > now() returning user_id`, [sha(token)]);
    if (!used.rowCount) throw new ApiError(400, 'invalid_token', 'This reset link is invalid, expired or already used. Ask for a new one.');
    const uid = used.rows[0].user_id;
    await db.query('update users set pw_hash = $2, pw_changed_at = now(), setup_pending = false where id = $1', [uid, hash]);
    await db.query('delete from sessions where user_id = $1', [uid]);
    await db.query('delete from password_resets where user_id = $1', [uid]);
    return { ok: true };
  });

  // ---- signed-in security: sessions, password change, two-step sign-in ----
  const audited = (q: { query: (s: string, v: unknown[]) => Promise<unknown> }, tenantId: string, actor: string, action: string, id: string, meta: object = {}) =>
    q.query('insert into audit_events (tenant_id, actor_id, action, entity, entity_id, meta) values ($1,$2,$3,$4,$5,$6)', [tenantId, actor, action, 'user', id, meta]);

  k.secure('get', '/auth/sessions', [], 'List my signed-in devices', async ({ p }) => ({
    sessions: (await db.query('select id, ip, user_agent as "userAgent", created_at as "createdAt", last_seen as "lastSeen" from sessions where user_id = $1 and expires_at > now() order by last_seen desc', [p.userId]))
      .rows.map((r) => ({ ...r, current: r.id === p.sessionId })),
  }));
  k.secure('post', '/auth/sessions/:id/revoke', [], 'Sign out one of my devices', async ({ p, param, q }) => {
    const r = await db.query('delete from sessions where id = $1 and user_id = $2', [param('id'), p.userId]).catch(() => ({ rowCount: 0 }));
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'No such session');
    await audited(q, p.tenantId, p.userId, 'session.revoke', p.userId);
    return { ok: true };
  });
  k.secure('post', '/auth/sessions/revoke-all', [], 'Sign out everywhere (including this device)', async ({ p, q, c }) => {
    await db.query('delete from sessions where user_id = $1', [p.userId]);
    await audited(q, p.tenantId, p.userId, 'session.revoke_all', p.userId);
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });
  k.secure('post', '/auth/password/change', [], 'Change my password (signs out my other devices)', async ({ p, body, q }) => {
    const b = await body();
    const cur = (await db.query('select pw_hash from users where id = $1', [p.userId])).rows[0];
    if (!(await verifyPassword(str(b.current, 'current', 1, 200), cur.pw_hash))) throw new ApiError(403, 'bad_credentials', 'Your current password is not correct');
    await db.query('update users set pw_hash = $2, pw_changed_at = now(), setup_pending = false where id = $1', [p.userId, await hashPassword(password(b.next))]);
    await db.query('delete from sessions where user_id = $1 and id <> $2', [p.userId, p.sessionId]);
    await audited(q, p.tenantId, p.userId, 'password.change', p.userId);
    return { ok: true };
  });

  k.secure('post', '/auth/mfa/begin', [], 'Start two-step sign-in setup (returns the authenticator secret)', async ({ p }) => {
    if (p.mfaEnabled) throw new ApiError(409, 'already_enabled', 'Two-step sign-in is already on. Turn it off first to enrol again.');
    const secret = newSecret();
    await db.query('update users set totp_secret = $2 where id = $1', [p.userId, await seal(db, secret)]);
    const mail = (await db.query('select email from users where id = $1', [p.userId])).rows[0].email;
    return { secret, otpauthUri: otpauthUri(secret, mail, 'SchoolKick') };
  });
  k.secure('post', '/auth/mfa/confirm', [], 'Finish setup with a code; returns one-time recovery codes (shown once)', async ({ p, body, q }) => {
    const b = await body();
    const u = (await db.query('select totp_secret, mfa_enabled from users where id = $1', [p.userId])).rows[0];
    if (u.mfa_enabled || !u.totp_secret) throw new ApiError(409, 'not_pending', 'Start setup first');
    const step = checkTotp(await open(db, u.totp_secret), str(b.code, 'code', 6, 6));
    if (step === null) throw new ApiError(400, 'bad_code', 'That code is not right. Check the time on your phone and try the next code.');
    const codes = newRecoveryCodes();
    await db.query('update users set mfa_enabled = true, totp_last_step = $2, mfa_recovery = $3 where id = $1', [p.userId, step, codes.map((x) => sha(x))]);
    await db.query('delete from sessions where user_id = $1 and id <> $2', [p.userId, p.sessionId]);
    await audited(q, p.tenantId, p.userId, 'mfa.enable', p.userId);
    return { recoveryCodes: codes };
  });
  k.secure('post', '/auth/mfa/disable', [], 'Turn off two-step sign-in (needs password and a code)', async ({ p, body, q }) => {
    const b = await body();
    const u = (await db.query('select pw_hash, totp_secret, mfa_enabled, totp_last_step, mfa_recovery from users where id = $1', [p.userId])).rows[0];
    if (!u.mfa_enabled) throw new ApiError(409, 'not_enabled', 'Two-step sign-in is not on');
    if (!(await verifyPassword(str(b.password, 'password', 1, 200), u.pw_hash))) throw new ApiError(403, 'bad_credentials', 'Your password is not correct');
    const code = str(b.code, 'code', 6, 20).replace(/\s/g, '');
    const ok = (/^\d{6}$/.test(code) && checkTotp(await open(db, u.totp_secret), code, Number(u.totp_last_step)) !== null) || (await useRecoveryCode(p.userId, u.mfa_recovery, code));
    if (!ok) throw new ApiError(400, 'bad_code', 'That code is not valid');
    await db.query('update users set mfa_enabled = false, totp_secret = null, mfa_recovery = $2 where id = $1', [p.userId, []]);
    await db.query('delete from sessions where user_id = $1 and id <> $2', [p.userId, p.sessionId]);
    await audited(q, p.tenantId, p.userId, 'mfa.disable', p.userId);
    return { ok: true };
  });
  // Lost phone and lost recovery codes: the institution owner verifies the person, then resets their second factor. Audited; signs them out.
  k.secure('post', '/users/:id/mfa/reset', ['owner'], 'Reset another person’s two-step sign-in after verifying who they are', async ({ p, param, q }) => {
    if (param('id') === p.userId) throw new ApiError(403, 'forbidden', 'Use your own recovery codes, or ask another owner');
    const r = await db.query('update users set mfa_enabled = false, totp_secret = null, mfa_recovery = $3 where id = $1 and tenant_id = $2 returning id', [param('id'), p.tenantId, []]).catch(() => ({ rowCount: 0, rows: [] }));
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'No such user');
    await db.query('delete from sessions where user_id = $1', [param('id')]);
    await audited(q, p.tenantId, p.userId, 'mfa.reset_by_owner', param('id'));
    return { ok: true };
  });
}
