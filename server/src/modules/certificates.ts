import { randomBytes } from 'node:crypto';
import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, isoDay, str, uuid } from '../validate.ts';
import { limiter } from '../auth.ts';
import type { Db } from '../db.ts';
import { nextNumber } from '../numbering.ts';

const STAFF = ['owner', 'registrar'] as const;
const KINDS = { bonafide: 'BON', transfer: 'TC', character: 'CHR', participation: 'PART' } as const;
const WORDING: Record<keyof typeof KINDS, (n: string, school: string, d: string) => string> = {
  bonafide: (n, s) => `This is to certify that ${n} is a bonafide learner of ${s}.`,
  transfer: (n, s) => `This is to certify that ${n} studied at ${s} and is granted a transfer certificate.`,
  character: (n, s) => `This is to certify that ${n}, a learner of ${s}, has borne good conduct and character.`,
  participation: (n, s, d) => `This is to certify that ${n} of ${s} participated in ${d || 'the stated activity'}.`,
};

export function certificatesModule(k: Kernel, db: Db) {
  const learner = async (x: Ctx, id: unknown) => {
    const l = (await x.q.query('select id, name from learners where id::text = $1 and tenant_id = $2', [uuid(id, 'learnerId'), x.p.tenantId])).rows[0];
    if (!l) throw new ApiError(404, 'not_found', 'Learner not found');
    return l as { id: string; name: string };
  };
  // ---- certificates: wording is fixed at issue time and the row can never change ----
  k.secure('post', '/certificates', [...STAFF], 'Issue a certificate (bonafide, transfer, character, participation) with a verification code', async (x) => {
    const b = await x.body(), kind = String(b.kind) as keyof typeof KINDS;
    if (!(kind in KINDS)) throw bad('kind must be bonafide, transfer, character or participation');
    const l = await learner(x, b.learnerId), detail = b.detail ? str(b.detail, 'detail', 2, 200) : '';
    const school = (await x.q.query('select name from tenants where id = $1', [x.p.tenantId])).rows[0].name;
    const number = await nextNumber(x.q, x.p.tenantId, `cert_${kind}`, KINDS[kind]), code = randomBytes(6).toString('hex').toUpperCase();
    const r = await x.q.query('insert into certificates (tenant_id, learner_id, kind, number, code, body, detail, issued_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id',
      [x.p.tenantId, l.id, kind, number, code, WORDING[kind](l.name, school, detail), detail || null, x.p.userId]);
    await x.audit('certificate.issue', 'learner', l.id, { kind, number });
    return x.c.json({ id: r.rows[0].id, number, code }, 201);
  });
  k.secure('get', '/certificates', [...STAFF], 'Certificates issued', async ({ q, p }) => ({
    certificates: (await q.query(`select c.id, c.number, c.kind, c.code, c.body, l.name as learner, c.issued_at as "issuedAt" from certificates c join learners l on l.id = c.learner_id where c.tenant_id = $1 order by c.issued_at desc limit 300`, [p.tenantId])).rows }));
  const limit = limiter(db, 'cert', 60, 60_000);
  k.pub('get', '/verify-certificate/:code', 'Check a certificate is genuine (public; shows the school, number, kind and date, not the learner’s name)', async ({ c, db, ip }) => {
    if (!(await limit(ip))) throw new ApiError(429, 'rate_limited', 'Too many requests');
    const r = (await db.query(`select c.number, c.kind, c.issued_at as "issuedAt", t.name as institution from certificates c join tenants t on t.id = c.tenant_id where c.code = $1`, [(c.req.param('code') ?? '').toUpperCase().slice(0, 20)])).rows[0];
    return r ? { valid: true, ...r } : c.json({ valid: false }, 404);
  });

  // ---- clubs, sports, achievements ----
  k.secure('post', '/activities/clubs', [...STAFF], 'Add a club or sport', async (x) => {
    const b = await x.body();
    if (!['club', 'sport'].includes(String(b.kind))) throw bad('kind must be club or sport');
    return x.c.json({ id: (await x.q.query('insert into clubs (tenant_id, name, kind) values ($1,$2,$3) returning id', [x.p.tenantId, str(b.name, 'name', 2, 80), b.kind]).catch((e) => { if (e.code === '23505') throw bad('That name is already used'); throw e; })).rows[0].id }, 201);
  });
  k.secure('get', '/activities/clubs', [...STAFF, 'teacher'], 'Clubs and sports with member counts', async ({ q, p }) => ({
    clubs: (await q.query(`select c.id, c.name, c.kind, (select count(*)::int from club_members m where m.club_id = c.id) as members from clubs c where c.tenant_id = $1 order by c.name`, [p.tenantId])).rows }));
  k.secure('post', '/activities/members', [...STAFF, 'teacher'], 'Add a learner to a club or sport', async (x) => {
    const b = await x.body(), l = await learner(x, b.learnerId);
    const r = await x.q.query(`insert into club_members (tenant_id, club_id, learner_id) select $1, id, $3 from clubs where id::text = $2 and tenant_id = $1 on conflict do nothing`, [x.p.tenantId, uuid(b.clubId, 'clubId'), l.id]);
    if (!(await x.q.query('select 1 from clubs where id::text = $1 and tenant_id = $2', [b.clubId, x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'Club not found');
    return x.c.json({ added: r.rowCount }, 201);
  });
  k.secure('post', '/activities/achievements', [...STAFF, 'teacher'], 'Record an achievement on a learner’s profile', async (x) => {
    const b = await x.body(), l = await learner(x, b.learnerId);
    if (b.clubId && !(await x.q.query('select 1 from clubs where id::text = $1 and tenant_id = $2', [uuid(b.clubId, 'clubId'), x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'Club not found');
    return x.c.json({ id: (await x.q.query('insert into achievements (tenant_id, learner_id, club_id, title, achieved_on, created_by) values ($1,$2,$3,$4,$5,$6) returning id', [x.p.tenantId, l.id, b.clubId ?? null, str(b.title, 'title', 2, 200), isoDay(b.achievedOn, 'achievedOn'), x.p.userId])).rows[0].id }, 201);
  });
  k.secure('get', '/activities/profile/:learnerId', [...STAFF, 'teacher'], 'A learner’s clubs, sports and achievements', async (x) => {
    const l = await learner(x, x.param('learnerId'));
    return {
      memberships: (await x.q.query(`select c.name, c.kind, m.joined_on::text as "joinedOn" from club_members m join clubs c on c.id = m.club_id where m.learner_id = $1 and m.tenant_id = $2 order by c.name`, [l.id, x.p.tenantId])).rows,
      achievements: (await x.q.query(`select a.title, a.achieved_on::text as "on", c.name as club from achievements a left join clubs c on c.id = a.club_id where a.learner_id = $1 and a.tenant_id = $2 order by a.achieved_on desc`, [l.id, x.p.tenantId])).rows,
    };
  });
}
