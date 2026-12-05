import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import type { Tx } from '../db.ts';
import { enqueueForGuardians } from '../notify.ts';
import { bad, str, uuid } from '../validate.ts';

const STAFF = ['owner', 'registrar', 'teacher'] as const;
type Audience = { kind: 'all' } | { kind: 'class'; classIds: string[] };

/** Queue one outbox row per linked guardian of every learner in the audience. Restricted people are not guardians, so they never get one. */
export async function publishAnnouncement(q: Tx, tenantId: string, id: string): Promise<number> {
  const a = (await q.query(`update announcements set state = 'published', published_at = now() where id = $1 and tenant_id = $2 and state = 'draft' returning audience`, [id, tenantId])).rows[0];
  if (!a) return 0;
  const aud = a.audience as Audience;
  const learners = (await q.query(
    aud.kind === 'all' ? 'select id as learner_id from learners where tenant_id = $1 and not archived' : 'select distinct learner_id from enrollments where tenant_id = $1 and class_id = any($2)',
    aud.kind === 'all' ? [tenantId] : [tenantId, aud.classIds])).rows;
  for (const l of learners) await enqueueForGuardians(q, tenantId, l.learner_id, 'announcement', `ann:${id}:${l.learner_id}`);
  return learners.length;
}

export function announcementsModule(k: Kernel) {
  const audienceOf = async (x: Ctx, v: any): Promise<Audience> => {
    if (v?.kind === 'all') {
      if (!x.staff) throw new ApiError(403, 'forbidden', 'Teachers can write only to their own classes');
      return { kind: 'all' };
    }
    if (v?.kind !== 'class' || !Array.isArray(v.classIds) || !v.classIds.length || v.classIds.length > 100) throw bad('audience must be {kind:"all"} or {kind:"class", classIds:[…]}');
    const ids = v.classIds.map((c: unknown) => uuid(c, 'classId'));
    const ok = (await x.q.query('select count(*)::int n from classes c where c.id = any($1) and c.tenant_id = $2 and ($3 or exists (select 1 from class_teachers ct where ct.class_id = c.id and ct.user_id = $4))', [ids, x.p.tenantId, x.staff, x.p.userId])).rows[0].n;
    if (ok !== ids.length) throw new ApiError(403, 'forbidden', 'You can write only to classes you teach');
    return { kind: 'class', classIds: ids };
  };

  k.secure('post', '/announcements', [...STAFF], 'Write a notice as a draft; choose all families or specific classes', async (x) => {
    const b = await x.body(), aud = await audienceOf(x, b.audience);
    const r = await x.q.query('insert into announcements (tenant_id, title, body, audience, publish_at, created_by) values ($1,$2,$3,$4,$5,$6) returning id',
      [x.p.tenantId, str(b.title, 'title', 1, 150), str(b.body, 'body', 1, 4000), JSON.stringify(aud), b.publishAt ? new Date(String(b.publishAt)) : null, x.p.userId]);
    if (b.publishAt && Number.isNaN(Date.parse(String(b.publishAt)))) throw bad('publishAt must be a date and time');
    await x.audit('announcement.draft', 'announcement', r.rows[0].id);
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('post', '/announcements/:id/publish', [...STAFF], 'Publish a draft now; families are told through the outbox', async (x) => {
    const a = (await x.q.query('select id, state, created_by from announcements where id::text = $1 and tenant_id = $2', [x.param('id'), x.p.tenantId])).rows[0];
    if (!a || (!x.staff && a.created_by !== x.p.userId)) throw new ApiError(404, 'not_found', 'Notice not found');
    if (a.state !== 'draft') throw new ApiError(409, 'bad_state', 'Already published');
    const n = await publishAnnouncement(x.q, x.p.tenantId, a.id);
    await x.audit('announcement.publish', 'announcement', a.id, { learners: n });
    return { published: true, learners: n };
  });
  k.secure('get', '/announcements', [...STAFF], 'Notices you wrote (all notices for staff) with read counts', async (x) => ({
    announcements: (await x.q.query(
      `select a.id, a.title, a.body, a.audience, a.state, a.publish_at as "publishAt", a.published_at as "publishedAt", u.name as author,
              (select count(*)::int from announcement_reads r where r.announcement_id = a.id) as reads,
              (select count(distinct n.recipient_user_id)::int from notifications n where n.template = 'announcement' and n.dedupe_key like 'ann:' || a.id || ':%') as recipients
         from announcements a join users u on u.id = a.created_by where a.tenant_id = $1 and ($2 or a.created_by = $3) order by a.created_at desc limit 100`, [x.p.tenantId, x.staff, x.p.userId])).rows,
  }));
  // Families: published notices addressed to all, or to a class one of their linked children is in.
  k.secure('get', '/guardian/announcements', ['guardian'], 'Notices for my family', async ({ q, p }) => ({
    announcements: (await q.query(
      `select a.id, a.title, a.body, a.published_at as "publishedAt", (r.user_id is not null) as read
         from announcements a left join announcement_reads r on r.announcement_id = a.id and r.user_id = $1
        where a.tenant_id = $2 and a.state = 'published' and (a.audience->>'kind' = 'all' or exists (
          select 1 from guardianships g join enrollments e on e.learner_id = g.learner_id
           where g.user_id = $1 and e.class_id::text in (select jsonb_array_elements_text(a.audience->'classIds')))) order by a.published_at desc limit 100`, [p.userId, p.tenantId])).rows,
  }));
  k.secure('post', '/guardian/announcements/:id/read', ['guardian'], 'Mark a notice as read', async ({ q, p, param }) => {
    const r = await q.query(`insert into announcement_reads (announcement_id, user_id, tenant_id) select a.id, $1, $2 from announcements a where a.id::text = $3 and a.tenant_id = $2 and a.state = 'published' and (a.audience->>'kind' = 'all' or exists (
        select 1 from guardianships g join enrollments e on e.learner_id = g.learner_id where g.user_id = $1 and e.class_id::text in (select jsonb_array_elements_text(a.audience->'classIds')))) on conflict do nothing returning announcement_id`, [p.userId, p.tenantId, param('id')]);
    if (!r.rowCount && !(await q.query('select 1 from announcement_reads where announcement_id::text = $1 and user_id = $2', [param('id'), p.userId])).rowCount) throw new ApiError(404, 'not_found', 'Notice not found');
    return { ok: true, firstRead: !!r.rowCount };
  });
}

/** Publish notices whose scheduled time has arrived. Runs from the worker; the row lock makes two processes safe. */
export async function publishDueAnnouncements(db: import('../db.ts').Db): Promise<number> {
  const c = await db.connect();
  let done = 0;
  try {
    await c.query('begin');
    const due = (await c.query(`select a.id, a.tenant_id from announcements a where a.state = 'draft' and a.publish_at is not null and a.publish_at <= now() for update skip locked limit 20`)).rows;
    for (const a of due) { await c.query(`set local role campusos_app; select set_config('app.tenant_id', '${a.tenant_id}', true)`); await publishAnnouncement(c, a.tenant_id, a.id); done++; await c.query('reset role'); }
    await c.query('commit');
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
  return done;
}
