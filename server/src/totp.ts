import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Db } from './db.ts';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const newSecret = () => {
  const b = randomBytes(20); let bits = '', out = '';
  for (const x of b) bits += x.toString(2).padStart(8, '0');
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
};
const decode = (s: string) => {
  let bits = ''; for (const ch of s) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  return Buffer.from(Array.from({ length: Math.floor(bits.length / 8) }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2)));
};
export const STEP_SECONDS = 30;
const hotp = (secret: string, counter: number) => {
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', decode(secret)).update(buf).digest();
  const o = h[19]! & 0xf;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, '0');
};
export const totpAt = (secret: string, ms = Date.now()) => hotp(secret, Math.floor(ms / 1000 / STEP_SECONDS));
/** Returns the accepted time step (so the caller can refuse a replay), or null. Allows one step of clock drift either way. */
export function checkTotp(secret: string, code: string, lastStep = 0, ms = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = Math.floor(ms / 1000 / STEP_SECONDS);
  for (const s of [now, now - 1, now + 1]) {
    if (s <= lastStep) continue;
    const want = Buffer.from(hotp(secret, s)), got = Buffer.from(code);
    if (timingSafeEqual(want, got)) return s;
  }
  return null;
}
export const otpauthUri = (secret: string, account: string, issuer: string) =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&digits=6&period=${STEP_SECONDS}`;

export const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const newRecoveryCodes = (n = 10) => Array.from({ length: n }, () => { const h = randomBytes(5).toString('hex'); return `${h.slice(0, 5)}-${h.slice(5)}`; });

let key: Buffer | null = null;
async function secretKey(db: Db): Promise<Buffer> {
  if (key) return key;
  await db.query(`insert into app_secrets (name, value) values ('mfa_key', $1) on conflict do nothing`, [randomBytes(32).toString('hex')]);
  key = Buffer.from((await db.query(`select value from app_secrets where name = 'mfa_key'`)).rows[0].value, 'hex');
  return key;
}
export async function seal(db: Db, plain: string): Promise<string> {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', await secretKey(db), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
}
export async function open(db: Db, sealed: string): Promise<string> {
  const [iv, tag, enc] = sealed.split('.').map((x) => Buffer.from(x, 'base64'));
  const d = createDecipheriv('aes-256-gcm', await secretKey(db), iv!); d.setAuthTag(tag!);
  return Buffer.concat([d.update(enc!), d.final()]).toString('utf8');
}
