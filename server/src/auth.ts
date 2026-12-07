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

/** Fixed-window limiter, in-memory (single node). */
export function limiter(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (key: string): boolean => {
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) {
      hits.set(key, { n: 1, reset: now + windowMs });
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
      return true;
    }
    return ++h.n <= max;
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
