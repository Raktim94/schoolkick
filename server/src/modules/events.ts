import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { enqueueForUsers } from '../notify.ts';
import { stash } from './recycle.ts';
import { bad, isoDay, str, uuid } from '../validate.ts';

const STAFF = ['owner', 'registrar', 'teacher'] as const;
const THREAD_ROLES = ['owner', 'registrar', 'teacher', 'guardian'] as const;
// Messages sent by families outside these local hours are marked so the teacher knows nobody expects an instant reply.
const WORK_START = 8, WORK_END = 18;

export function eventsModule(k: Kernel) {
  // ---------- events calendar ----------
  k.secure('post', '/events', [...STAFF], 'Add a school event for everyone or for classes you teach', async (x) => {
    const b = await x.body(), au = b.audience as { kind?: string; classIds?: unknown[] } | undefined;
    let audience: object = { kind: 'all' };
    if (au?.kind === 'class') {
      if (!Array.isArray(au?.classIds) || !au.classIds.length || au.classIds.length > 100) throw bad('classIds must list 1 to 100 classes');
      const ids = au.classIds.map((c: unknown) => uuid(c, 'classId'));
      const ok = (await x.q.query('select count(*)::int n from classes c where c.id = any($1) and c.tenant_id = $2 and ($3 or exists (select 1 from class_teachers ct where ct.class_id = c.id and ct.user_id = $4))', [ids, x.p.tenantId, x.staff, x.p.userId])).rows[0].n;
      if (ok !== ids.length) throw new ApiError(403, 'forbidden', 'You can add events only for classes you teach');
      audience = { kind: 'class', classIds: ids };
    } else if (!x.staff) throw new ApiError(403, 'forbidden', 'Teachers can add events only for their own classes');
    else if (au?.kind === 'programme' || au?.kind === 'route' || au?.kind === 'list') {
      // Staff-only audiences are resolved to the learners they cover at the time of sending, so later changes never widen who saw it.
      const src = au as { programmeId?: unknown; routeId?: unknown; learnerIds?: unknown[] };
      const rows = au.kind === 'programme'
        ? (await x.q.query('select learner_id from learner_programmes where programme_id = $1 and tenant_id = $2', [uuid(src.programmeId, 'programmeId'), x.p.tenantId])).rows
        : au.kind === 'route'
          ? (await x.q.query('select learner_id from transport_assignments where route_id = $1 and tenant_id = $2', [uuid(src.routeId, 'routeId'), x.p.tenantId])).rows
          : (await x.q.query('select id as learner_id from learners where id = any($1) and tenant_id = $2', [(Array.isArray(src.learnerIds) ? src.learnerIds : []).slice(0, 500).map((v) => uuid(v, 'learnerId')), x.p.tenantId])).rows;
      if (!rows.length) throw bad('That audience has no learners');
      audience = { kind: 'learners', source: au.kind, learnerIds: rows.map((r) => r.learner_id) };
    }
    const starts = isoDay(b.startsOn, 'startsOn'), ends = b.endsOn ? isoDay(b.endsOn, 'endsOn') : starts;
    if (ends < starts) throw bad('endsOn cannot be before startsOn');
    const r = await x.q.query('insert into school_events (tenant_id, title, details, location, starts_on, ends_on, audience, created_by, link) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id',
      [x.p.tenantId, str(b.title, 'title', 1, 150), b.details ? str(b.details, 'details', 1, 2000) : null, b.location ? str(b.location, 'location', 1, 150) : null, starts, ends, JSON.stringify(audience), x.p.userId, (() => { const l = b.link ? str(b.link, 'link', 8, 500) : null; if (l && !/^https:\/\/[^\s]+$/.test(l)) throw bad('link must be an https address'); return l; })()]);
    // Tell exactly the guardians the audience covers; the notice itself carries no event details.
    const au2 = audience as { kind: string; classIds?: string[] };
    const who = (await x.q.query(
      (audience as { kind: string }).kind === 'learners'
        ? `select distinct g.user_id from guardianships g where g.tenant_id = $1 and g.learner_id::text in (select jsonb_array_elements_text($2::jsonb->'learnerIds'))`
        : au2.kind === 'class'
        ? `select distinct g.user_id from guardianships g join enrollments e on e.learner_id = g.learner_id where g.tenant_id = $1 and e.class_id = any($2)`
        : `select distinct user_id from guardianships where tenant_id = $1 and $2::uuid[] is null`, [x.p.tenantId, (audience as { kind: string }).kind === 'learners' ? JSON.stringify(audience) : au2.kind === 'class' ? au2.classIds : null])).rows.map((w) => w.user_id as string);
    if (who.length) await enqueueForUsers(x.q, x.p.tenantId, who, 'new_event', `event:${r.rows[0].id}`);
    await x.audit('event.create', 'event', r.rows[0].id);
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/events', [...STAFF], 'Upcoming and recent events with RSVP counts', async (x) => ({
    events: (await x.q.query(
      `select e.id, e.title, e.details, e.location, e.link, to_char(e.starts_on,'YYYY-MM-DD') as "startsOn", to_char(e.ends_on,'YYYY-MM-DD') as "endsOn", e.audience,
              (select count(*) filter (where response='yes')::int from event_rsvps r where r.event_id = e.id) as yes,
              (select count(*) filter (where response='no')::int from event_rsvps r where r.event_id = e.id) as no,
              (select count(*) filter (where response='maybe')::int from event_rsvps r where r.event_id = e.id) as maybe
         from school_events e where e.tenant_id = $1 and e.ends_on >= current_date - 30 order by e.starts_on limit 200`, [x.p.tenantId])).rows,
  }));
  // Per-recipient delivery for one event, from the outbox. Staff only; teachers see events they created.
  k.secure('get', '/events/:id/delivery', [...STAFF], 'Who was notified of an event and whether it was sent', async (x) => {
    const ev = (await x.q.query('select id from school_events where id::text = $1 and tenant_id = $2 and ($3 or created_by = $4)', [x.param('id'), x.p.tenantId, x.staff, x.p.userId])).rows[0];
    if (!ev) throw new ApiError(404, 'not_found', 'Event not found');
    return { recipients: (await x.q.query(`select u.name, u.email, n.status, n.sent_at as "sentAt", n.skipped_reason as "skippedReason", n.last_error is not null as failed
      from notifications n join users u on u.id = n.recipient_user_id where n.tenant_id = $1 and n.dedupe_key = $2 order by u.name`, [x.p.tenantId, `event:${ev.id}`])).rows };
  });
  k.secure('post', '/events/:id/remove', [...STAFF], 'Remove an event you created (staff: any). It can be put back from the recycle bin or with Undo', async (x) => {
    const ev = (await x.q.query(`select id, title, to_char(starts_on,'YYYY-MM-DD') as day from school_events where id::text = $1 and tenant_id = $2 and ($3 or created_by = $4)`, [x.param('id'), x.p.tenantId, x.staff, x.p.userId])).rows[0];
    if (!ev) throw new ApiError(404, 'not_found', 'Event not found');
    const rec = await stash(x, 'event', `${ev.title} (${ev.day})`, { school_events: { col: 'id', val: ev.id }, event_rsvps: { col: 'event_id', val: ev.id } });
    await x.q.query('delete from school_events where id = $1', [ev.id]);
    await x.audit('event.remove', 'event', ev.id);
    return { removed: true, ...rec };
  });
  const visibleToGuardian = `(e.audience->>'kind' = 'all' or exists (select 1 from guardianships g join enrollments en on en.learner_id = g.learner_id
      where g.user_id = $1 and en.class_id::text in (select jsonb_array_elements_text(e.audience->'classIds')))
      or exists (select 1 from guardianships g where g.user_id = $1 and e.audience->>'kind' = 'learners' and g.learner_id::text in (select jsonb_array_elements_text(e.audience->'learnerIds'))))`;
  k.secure('get', '/guardian/events', ['guardian'], 'Events for my family, with my answer', async ({ q, p }) => ({
    events: (await q.query(
      `select e.id, e.title, e.details, e.location, e.link, to_char(e.starts_on,'YYYY-MM-DD') as "startsOn", to_char(e.ends_on,'YYYY-MM-DD') as "endsOn", r.response as "myResponse"
         from school_events e left join event_rsvps r on r.event_id = e.id and r.user_id = $1
        where e.tenant_id = $2 and e.ends_on >= current_date and ${visibleToGuardian} order by e.starts_on limit 100`, [p.userId, p.tenantId])).rows,
  }));
  k.secure('post', '/guardian/events/:id/rsvp', ['guardian'], 'Answer yes, no or maybe; you can change it later', async (x) => {
    const b = await x.body();
    if (!['yes', 'no', 'maybe'].includes(String(b.response))) throw bad('response must be yes, no or maybe');
    const r = await x.q.query(
      `insert into event_rsvps (event_id, user_id, tenant_id, response) select e.id, $1, $2, $4 from school_events e where e.id::text = $3 and e.tenant_id = $2 and ${visibleToGuardian}
       on conflict (event_id, user_id) do update set response = excluded.response, updated_at = now() returning event_id`, [x.p.userId, x.p.tenantId, x.param('id'), String(b.response)]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Event not found');
    return { response: b.response };
  });

  // ---------- parent-teacher messages ----------
  const hourIn = (tz: string) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hour12: false }).format(new Date()));
  /** A thread is open to its guardian, its teacher, and (once escalated) to the owner and registrar who moderate. */
  const threadFor = async (x: Ctx, id: string) => {
    const t = (await x.q.query(
      `select t.id, t.learner_id as "learnerId", t.guardian_id as "guardianId", t.teacher_id as "teacherId", t.subject, t.escalated_at as "escalatedAt", l.name as learner, g.name as guardian, te.name as teacher
         from parent_threads t join learners l on l.id = t.learner_id join users g on g.id = t.guardian_id join users te on te.id = t.teacher_id
        where t.id::text = $1 and t.tenant_id = $2`, [id, x.p.tenantId])).rows[0];
    const party = t && (t.guardianId === x.p.userId || t.teacherId === x.p.userId);
    if (!t || !(party || (x.staff && t.escalatedAt))) throw new ApiError(404, 'not_found', 'Conversation not found');
    return t;
  };
  k.secure('post', '/threads', [...THREAD_ROLES], 'A parent starts a conversation with a teacher of their child', async (x) => {
    if (!x.p.roles.includes('guardian')) throw new ApiError(403, 'forbidden', 'Conversations are started by parents or guardians');
    const b = await x.body(), learnerId = uuid(b.learnerId, 'learnerId'), teacherId = uuid(b.teacherId, 'teacherId');
    const ok = (await x.q.query(
      `select 1 from guardianships g join enrollments e on e.learner_id = g.learner_id join class_teachers ct on ct.class_id = e.class_id
        where g.user_id = $1 and g.learner_id = $2 and ct.user_id = $3 and g.tenant_id = $4 limit 1`, [x.p.userId, learnerId, teacherId, x.p.tenantId])).rowCount;
    if (!ok) throw new ApiError(403, 'forbidden', 'You can write only to a teacher of your own child’s class');
    const t = (await x.q.query('insert into parent_threads (tenant_id, learner_id, guardian_id, teacher_id, subject) values ($1,$2,$3,$4,$5) returning id', [x.p.tenantId, learnerId, x.p.userId, teacherId, str(b.subject, 'subject', 1, 120)])).rows[0];
    const h = hourIn(x.p.timezone);
    await x.q.query('insert into parent_messages (thread_id, tenant_id, sender_id, body, after_hours) values ($1,$2,$3,$4,$5)', [t.id, x.p.tenantId, x.p.userId, str(b.body, 'body', 1, 2000), h < WORK_START || h >= WORK_END]);
    await enqueueForUsers(x.q, x.p.tenantId, [teacherId], 'new_message', `thread:${t.id}:start`);
    await x.audit('thread.start', 'thread', t.id);
    return x.c.json({ id: t.id }, 201);
  });
  k.secure('get', '/threads', [...THREAD_ROLES], 'My conversations (owner and registrar: escalated ones)', async (x) => {
    const mine = x.p.roles.includes('guardian') ? 'guardian_id' : 'teacher_id';
    const own = x.p.roles.includes('guardian') || x.p.roles.includes('teacher');
    return { threads: (await x.q.query(
      `select t.id, t.subject, l.name as learner, g.name as guardian, te.name as teacher, t.escalated_at as "escalatedAt",
              (select max(id) from parent_messages m where m.thread_id = t.id) as "lastId",
              (select count(*)::int from parent_messages m where m.thread_id = t.id and m.sender_id <> $1 and m.id > coalesce((select last_id from parent_thread_reads r where r.thread_id = t.id and r.user_id = $1), 0)) as unread
         from parent_threads t join learners l on l.id = t.learner_id join users g on g.id = t.guardian_id join users te on te.id = t.teacher_id
        where t.tenant_id = $2 and (${own ? `t.${mine} = $1` : 'false'} or ($3 and t.escalated_at is not null)) order by 6 desc nulls last, "lastId" desc limit 100`, [x.p.userId, x.p.tenantId, x.staff])).rows };
  });
  k.secure('get', '/threads/:id', [...THREAD_ROLES], 'Read a conversation; marks it read for you', async (x) => {
    const t = await threadFor(x, x.param('id'));
    const messages = (await x.q.query(`select m.id, u.name as sender, m.sender_id = $2 as mine, m.body, m.after_hours as "afterHours", m.created_at as "at" from parent_messages m join users u on u.id = m.sender_id where m.thread_id = $1 order by m.id`, [t.id, x.p.userId])).rows;
    if (messages.length) await x.q.query('insert into parent_thread_reads (thread_id, user_id, tenant_id, last_id) values ($1,$2,$3,$4) on conflict (thread_id, user_id) do update set last_id = greatest(parent_thread_reads.last_id, excluded.last_id)', [t.id, x.p.userId, x.p.tenantId, messages[messages.length - 1].id]);
    if (x.staff && t.escalatedAt && t.guardianId !== x.p.userId && t.teacherId !== x.p.userId) await x.audit('thread.moderator_view', 'thread', t.id);
    const { guardianId: _g, teacherId: _t, learnerId: _l, ...pub } = t;
    return { ...pub, messages, workingHours: `${WORK_START}:00 to ${WORK_END}:00` };
  });
  k.secure('post', '/threads/:id/messages', [...THREAD_ROLES], 'Reply in a conversation', async (x) => {
    const t = await threadFor(x, x.param('id')), b = await x.body();
    const h = hourIn(x.p.timezone), guardian = t.guardianId === x.p.userId;
    const r = await x.q.query('insert into parent_messages (thread_id, tenant_id, sender_id, body, after_hours) values ($1,$2,$3,$4,$5) returning id', [t.id, x.p.tenantId, x.p.userId, str(b.body, 'body', 1, 2000), guardian && (h < WORK_START || h >= WORK_END)]);
    // The other side hears about it; moderators reading an escalated thread are not notified of their own replies.
    const others = [t.guardianId, t.teacherId].filter((u: string) => u !== x.p.userId);
    await enqueueForUsers(x.q, x.p.tenantId, others, 'new_message', `msg:${r.rows[0].id}`);
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('post', '/threads/:id/escalate', [...THREAD_ROLES], 'Either side can ask the school office to step in', async (x) => {
    const t = await threadFor(x, x.param('id'));
    if (t.guardianId !== x.p.userId && t.teacherId !== x.p.userId) throw new ApiError(403, 'forbidden', 'Only the parent or the teacher can escalate');
    await x.q.query('update parent_threads set escalated_at = coalesce(escalated_at, now()), escalated_by = coalesce(escalated_by, $2) where id = $1', [t.id, x.p.userId]);
    await x.audit('thread.escalate', 'thread', t.id);
    return { escalated: true };
  });
  // Which teachers a parent may write to for a child.
  k.secure('get', '/guardian/teachers', ['guardian'], 'Teachers of my children’s classes', async ({ q, p }) => ({
    teachers: (await q.query(
      `select distinct g.learner_id as "learnerId", l.name as learner, u.id as "teacherId", u.name as teacher, c.name as class
         from guardianships g join learners l on l.id = g.learner_id join enrollments e on e.learner_id = g.learner_id join classes c on c.id = e.class_id
         join class_teachers ct on ct.class_id = c.id join users u on u.id = ct.user_id where g.user_id = $1 and g.tenant_id = $2 order by l.name, u.name`, [p.userId, p.tenantId])).rows,
  }));
}
