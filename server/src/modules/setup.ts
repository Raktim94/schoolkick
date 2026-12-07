import type { Kernel } from '../kernel.ts';
import type { Db } from '../db.ts';
import type { Mailer } from '../mail.ts';
import { sendInvites } from './imports.ts';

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
}
