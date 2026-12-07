import { randomBytes } from 'node:crypto';
import { hashPassword } from '../auth.ts';
import type { Db } from '../db.ts';
import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import type { Mailer } from '../mail.ts';
import { uuid } from '../validate.ts';
import { sendInvites } from './imports.ts';

/**
 * Parent consent for a learner's own sign-in. A CSV or API upload cannot create the account of a learner who is under 13 (or has no date of birth on record):
 * it leaves a request here, and a linked parent approves or declines it from their own screen. Approving creates the account with that parent recorded as the consent.
 */
export function learnerConsentModule(k: Kernel, db: Db, opts: { mailer: Mailer; siteUrl: string }) {
  const WHO = ['owner', 'registrar', 'guardian'] as const;
  k.secure('get', '/learner-consents', [...WHO], 'Learner sign-in requests: a parent sees the ones for their own children, staff see all', async (x) => {
    const mine = x.p.roles.includes('guardian') && !x.staff;
    return { requests: (await x.q.query(
      `select r.id, r.status, r.email, r.requested_at as "requestedAt", r.decided_at as "decidedAt", l.id as "learnerId", l.name as learner, l.external_id as "studentId"
         from learner_account_requests r join learners l on l.id = r.learner_id
        where r.tenant_id = $1 and ($2::boolean is false or exists (select 1 from guardianships g where g.learner_id = r.learner_id and g.user_id = $3))
          and (r.status = 'pending' or r.decided_at > now() - interval '30 days')
        order by (r.status = 'pending') desc, r.requested_at desc limit 300`, [x.p.tenantId, mine, x.p.userId])).rows };
  });

  const open = async (x: Ctx) => {
    const r = (await x.q.query(`select r.id, r.learner_id as "learnerId", r.email, r.status, l.name from learner_account_requests r join learners l on l.id = r.learner_id where r.id = $1 and r.tenant_id = $2 for update of r`, [uuid(x.param('id'), 'id'), x.p.tenantId])).rows[0];
    if (!r) throw new ApiError(404, 'not_found', 'Request not found');
    if (r.status !== 'pending') throw new ApiError(409, 'already_decided', 'This request has already been answered');
    return r as { id: string; learnerId: string; email: string; name: string };
  };
  const isParent = async (x: Ctx, learnerId: string) =>
    (await x.q.query('select 1 from guardianships where user_id = $1 and learner_id = $2 and tenant_id = $3', [x.p.userId, learnerId, x.p.tenantId])).rowCount;

  k.secure('post', '/learner-consents/:id/approve', ['guardian'], 'A parent consents to their child having their own sign-in; the account is created and the child is emailed a link to choose a password', async (x) => {
    const r = await open(x);
    if (!(await isParent(x, r.learnerId))) throw new ApiError(404, 'not_found', 'Request not found');
    if ((await x.q.query('select 1 from learner_accounts where learner_id = $1', [r.learnerId])).rowCount) throw new ApiError(409, 'duplicate', 'This learner already has a sign-in');
    const hash = await hashPassword(randomBytes(18).toString('base64url'));
    const u = await x.q.query(`insert into users (tenant_id, email, name, pw_hash, roles, setup_pending) values ($1,$2,$3,$4,'{learner}',true) on conflict (tenant_id, email) do nothing returning id`, [x.p.tenantId, r.email, r.name, hash]);
    if (!u.rowCount) throw new ApiError(409, 'duplicate', 'That email address is already used by another account. Ask the school to send a new request with a different address.');
    const uid = u.rows[0].id as string;
    await x.q.query('insert into learner_accounts (user_id, learner_id, tenant_id, consent_by, consent_at, created_by) values ($1,$2,$3,$4,now(),$4)', [uid, r.learnerId, x.p.tenantId, x.p.userId]);
    await x.q.query(`update learner_account_requests set status = 'approved', decided_by = $2, decided_at = now(), user_id = $3 where id = $1`, [r.id, x.p.userId, uid]);
    await x.audit('learner.portal.create', 'learner', r.learnerId, { consent: true, via: 'parent-request' });
    if (opts.mailer.configured) {
      const inst = (await x.q.query('select name from tenants where id = $1', [x.p.tenantId])).rows[0]?.name ?? 'Your school';
      x.after(() => sendInvites(db, opts.mailer, opts.siteUrl, inst, [{ id: uid, email: r.email, name: r.name }]));
    }
    return { approved: true, invited: opts.mailer.configured };
  });
  k.secure('post', '/learner-consents/:id/decline', [...WHO], 'A parent (or the school) turns a learner sign-in request down; nothing is created', async (x) => {
    const r = await open(x);
    if (!x.staff && !(await isParent(x, r.learnerId))) throw new ApiError(404, 'not_found', 'Request not found');
    await x.q.query(`update learner_account_requests set status = 'declined', decided_by = $2, decided_at = now() where id = $1`, [r.id, x.p.userId]);
    await x.audit('learner.portal.declined', 'learner', r.learnerId, { by: x.staff ? 'school' : 'parent' });
    return { declined: true };
  });
}
