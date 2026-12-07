import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Db } from './db.ts';

const scryptAsync = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>;

export const ROLES = ['owner', 'registrar', 'teacher', 'finance', 'guardian', 'learner'] as const;
export type Role = (typeof ROLES)[number];
export type Principal = { userId: string; tenantId: string; roles: Role[]; name: string; timezone: string; currency: string; sessionId: string; mfaEnabled: boolean; campusId: string | null };

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await scryptAsync(pw, salt, 64)).toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [, salt, hash] = stored.split('$');
  if (!salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = await scryptAsync(pw, Buffer.from(salt, 'base64'), want.length);
  return got.length === want.length && timingSafeEqual(got, want);
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const SESSION_DAYS = 14;

export async function createSession(db: Db, userId: string, tenantId: string, meta: { ip?: string; userAgent?: string } = {}): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `insert into sessions (token_hash, user_id, tenant_id, expires_at, ip, user_agent) values ($1,$2,$3, now() + make_interval(days => $4), $5, $6)`,
    [sha(token), userId, tenantId, SESSION_DAYS, meta.ip ?? null, (meta.userAgent ?? '').slice(0, 200) || null],
  );
  return token;
}

export const destroySession = (db: Db, token: string) => db.query('delete from sessions where token_hash = $1', [sha(token)]);

/** Resolve a session token to a principal. Tenant and roles always come from the DB, never from the client. */
export async function principalFor(db: Db, token: string): Promise<Principal | null> {
  const { rows } = await db.query(
    `select u.id, u.tenant_id, u.roles, u.name, t.timezone, t.currency, s.id as sid, u.mfa_enabled, u.campus_id, (s.last_seen < now() - interval '5 minutes') as stale from sessions s
       join users u on u.id = s.user_id and u.tenant_id = s.tenant_id and u.active
       join tenants t on t.id = u.tenant_id
      where s.token_hash = $1 and s.expires_at > now()`,
    [sha(token)],
  );
  const r = rows[0];
  if (r?.stale) await db.query('update sessions set last_seen = now() where id = $1', [r.sid]);
  return r ? { sessionId: r.sid, mfaEnabled: r.mfa_enabled, userId: r.id, tenantId: r.tenant_id, roles: r.roles, name: r.name, timezone: r.timezone, currency: r.currency, campusId: r.campus_id ?? null } : null;
}

/**
 * Fixed-window limiter kept in Postgres, so a restart does not reset it and two server processes share one count.
 * Resolves true while the caller is within `max` hits per window. Keys are hashed before storing.
 */
export function limiter(db: Db, name: string, max: number, windowMs: number) {
  return async (key: string): Promise<boolean> => {
    const k = sha(`${name}|${key}`);
    const r = await db.query(
      `insert into rate_limits (key, n, reset_at) values ($1, 1, now() + make_interval(secs => $2))
       on conflict (key) do update set n = case when rate_limits.reset_at <= now() then 1 else rate_limits.n + 1 end,
                                       reset_at = case when rate_limits.reset_at <= now() then now() + make_interval(secs => $2) else rate_limits.reset_at end
       returning n`, [k, windowMs / 1000]);
    if (Math.random() < 0.01) void db.query('delete from rate_limits where reset_at < now() - interval \'1 hour\'').catch(() => {});
    return r.rows[0].n <= max;
  };
}

/**
 * Resolve an `sk_` API key that carries the `admin` scope to the owner who created it, so an AI agent or a back-office script can use
 * every signed-in route. Roles always come from the DB: if the creator was demoted or deactivated, the key stops working.
 */
export async function principalForKey(db: Db, secret: string): Promise<(Principal & { keyId: string }) | null> {
  const { rows } = await db.query(
    `select k.id as kid, u.id, u.tenant_id, u.roles, u.name, t.timezone, t.currency from api_keys k
       join users u on u.id = k.created_by and u.tenant_id = k.tenant_id and u.active and 'owner' = any(u.roles)
       join tenants t on t.id = u.tenant_id
      where k.secret_hash = $1 and k.revoked_at is null and 'admin' = any(k.scopes)`,
    [sha(secret)],
  );
  const r = rows[0];
  return r ? { keyId: r.kid, sessionId: `key:${r.kid}`, mfaEnabled: true, userId: r.id, tenantId: r.tenant_id, roles: r.roles, name: r.name, timezone: r.timezone, currency: r.currency, campusId: null } : null;
}
