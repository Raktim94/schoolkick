import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { enqueueForGuardians } from '../notify.ts';
import { bad, isoDay, str, todayIn, uuid } from '../validate.ts';

const STAFF = ['owner', 'registrar', 'teacher'] as const;

export function homeworkModule(k: Kernel) {
  /** A teacher may act only on classes they are assigned to. Staff may act on any class. */
  const classOk = async (x: Ctx, classId: string) => {
    const ok = (await x.q.query('select 1 from classes c where c.id = $1 and c.tenant_id = $2 and ($3 or exists (select 1 from class_teachers ct where ct.class_id = c.id and ct.user_id = $4))', [classId, x.p.tenantId, x.staff, x.p.userId])).rowCount;
    if (!ok) throw new ApiError(403, 'forbidden', 'You are not assigned to this class');
  };

  k.secure('post', '/homework', [...STAFF], 'Set homework for a class (guardians are told generically)', async (x) => {
    const b = await x.body(), classId = uuid(b.classId, 'classId'); await classOk(x, classId);
    const due = isoDay(b.dueOn, 'dueOn');
    if (due < todayIn(x.p.timezone)) throw bad('dueOn cannot be in the past');
    const link = b.link ? str(b.link, 'link', 8, 500) : null;
    if (link && !/^https?:\/\//.test(link)) throw bad('link must start with http:// or https://');
    const r = await x.q.query('insert into homework (tenant_id, class_id, subject_id, title, details, link, due_on, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id',
      [x.p.tenantId, classId, b.subjectId ? uuid(b.subjectId, 'subjectId') : null, str(b.title, 'title', 1, 150), b.details ? str(b.details, 'details', 1, 2000) : null, link, due, x.p.userId]);
    for (const l of (await x.q.query('select learner_id from enrollments where class_id = $1', [classId])).rows) await enqueueForGuardians(x.q, x.p.tenantId, l.learner_id, 'homework_assigned', `hw:${r.rows[0].id}:${l.learner_id}`);
    await x.audit('homework.create', 'homework', r.rows[0].id);
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/homework', [...STAFF], 'Homework for classes you can see', async (x) => ({
    homework: (await x.q.query(
      `select h.id, h.title, h.details, h.link, h.due_on::text as "dueOn", c.name as class, h.class_id as "classId", s.name as subject,
              (select count(*)::int from enrollments e where e.class_id = h.class_id) as learners,
              (select count(*)::int from (select distinct on (learner_id) status from homework_status where homework_id = h.id order by learner_id, id desc) z where status = 'done') as done
         from homework h join classes c on c.id = h.class_id left join subjects s on s.id = h.subject_id
        where h.tenant_id = $1 and ($2 or exists (select 1 from class_teachers ct where ct.class_id = h.class_id and ct.user_id = $3)) and ($4::text is null or h.class_id::text = $4) order by h.due_on desc limit 200`,
      [x.p.tenantId, x.staff, x.p.userId, x.qs('classId') ?? null])).rows,
  }));
  k.secure('put', '/homework/:id/status', [...STAFF], 'Mark learners done, late or missing (append-only)', async (x) => {
    const h = (await x.q.query('select id, class_id from homework where id::text = $1 and tenant_id = $2', [x.param('id'), x.p.tenantId])).rows[0];
    if (!h) throw new ApiError(404, 'not_found', 'Homework not found');
    await classOk(x, h.class_id);
    const marks = Array.isArray((await x.body()).marks) ? (await x.body()).marks : [];
    return { saved: await (async () => {
      let n = 0;
      for (const m of marks as { learnerId: string; status: string }[]) {
        if (!['done', 'late', 'missing'].includes(m.status)) throw bad('status must be done, late or missing');
        const lid = uuid(m.learnerId, 'learnerId');
        if (!(await x.q.query('select 1 from enrollments where class_id = $1 and learner_id = $2', [h.class_id, lid])).rowCount) throw bad('Learner is not in this class');
        const cur = (await x.q.query('select status from homework_status where homework_id = $1 and learner_id = $2 order by id desc limit 1', [h.id, lid])).rows[0];
        if (cur?.status === m.status) continue;
        await x.q.query('insert into homework_status (tenant_id, homework_id, learner_id, status, actor_id) values ($1,$2,$3,$4,$5)', [x.p.tenantId, h.id, lid, m.status, x.p.userId]); n++;
      }
      return n;
    })() };
  });
  // Families see homework for the classes their linked children are in, and each child's own status. Nothing else.
  k.secure('get', '/guardian/homework', ['guardian'], 'Homework for my children’s classes', async ({ q, p }) => ({
    homework: (await q.query(
      `select h.id, h.title, h.details, h.link, h.due_on::text as "dueOn", l.id as "learnerId", l.name as learner, c.name as class, s.name as subject,
              (select status from homework_status hs where hs.homework_id = h.id and hs.learner_id = l.id order by id desc limit 1) as status
         from guardianships g join learners l on l.id = g.learner_id join enrollments e on e.learner_id = l.id join homework h on h.class_id = e.class_id
         join classes c on c.id = h.class_id left join subjects s on s.id = h.subject_id
        where g.user_id = $1 and g.tenant_id = $2 and h.due_on >= current_date - 14 order by h.due_on, l.name`, [p.userId, p.tenantId])).rows,
  }));

  k.secure('post', '/syllabus/units', [...STAFF], 'Add a syllabus unit for a class and subject', async (x) => {
    const b = await x.body(), classId = uuid(b.classId, 'classId'); await classOk(x, classId);
    const r = await x.q.query('insert into syllabus_units (tenant_id, class_id, subject_id, title, ordinal) select $1,$2,s.id,$4,$5 from subjects s where s.id = $3 and s.tenant_id = $1 on conflict do nothing returning id',
      [x.p.tenantId, classId, uuid(b.subjectId, 'subjectId'), str(b.title, 'title', 1, 150), Number.isInteger(b.ordinal) ? b.ordinal : 1]);
    if (!r.rowCount) throw new ApiError(409, 'conflict', 'Subject not found, or that unit already exists for this class');
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('put', '/syllabus/units/:id/progress', [...STAFF], 'Record how much of a unit is covered (history is kept)', async (x) => {
    const u = (await x.q.query('select id, class_id from syllabus_units where id::text = $1 and tenant_id = $2', [x.param('id'), x.p.tenantId])).rows[0];
    if (!u) throw new ApiError(404, 'not_found', 'Unit not found');
    await classOk(x, u.class_id);
    const pct = Number((await x.body()).percent);
    if (!Number.isInteger(pct) || pct < 0 || pct > 100) throw bad('percent must be a whole number from 0 to 100');
    await x.q.query('insert into syllabus_progress (tenant_id, unit_id, percent, actor_id) values ($1,$2,$3,$4)', [x.p.tenantId, u.id, pct, x.p.userId]);
    return { percent: pct };
  });
  /** Coverage per class and subject (average of units) with the teachers of that class. */
  k.secure('get', '/syllabus/coverage', [...STAFF], 'Syllabus coverage by class and subject', async (x) => ({
    coverage: (await x.q.query(
      `select c.id as "classId", c.name as class, s.name as subject, count(u.id)::int as units, round(avg(coalesce(pr.percent, 0)))::int as percent,
              coalesce((select array_agg(usr.name order by usr.name) from class_teachers ct join users usr on usr.id = ct.user_id where ct.class_id = c.id), '{}') as teachers,
              coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'title', u.title, 'percent', coalesce(pr.percent, 0)) order by u.ordinal, u.title), '[]') as "unitList"
         from syllabus_units u join classes c on c.id = u.class_id join subjects s on s.id = u.subject_id
         left join lateral (select percent from syllabus_progress where unit_id = u.id order by id desc limit 1) pr on true
        where u.tenant_id = $1 and ($2 or exists (select 1 from class_teachers ct where ct.class_id = c.id and ct.user_id = $3)) group by c.id, c.name, s.id, s.name order by c.name, s.name`, [x.p.tenantId, x.staff, x.p.userId])).rows,
  }));

  k.secure('post', '/lesson-plans', [...STAFF], 'Write a lesson plan for a class on a day', async (x) => {
    const b = await x.body(), classId = uuid(b.classId, 'classId'); await classOk(x, classId);
    const r = await x.q.query('insert into lesson_plans (tenant_id, class_id, subject_id, day, title, objectives, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id',
      [x.p.tenantId, classId, b.subjectId ? uuid(b.subjectId, 'subjectId') : null, isoDay(b.day, 'day'), str(b.title, 'title', 1, 150), b.objectives ? str(b.objectives, 'objectives', 1, 2000) : null, x.p.userId]);
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/lesson-plans', [...STAFF], 'Lesson plans for classes you can see', async (x) => ({
    plans: (await x.q.query(
      `select p.id, p.day::text, p.title, p.objectives, c.name as class, s.name as subject, u.name as author from lesson_plans p join classes c on c.id = p.class_id left join subjects s on s.id = p.subject_id join users u on u.id = p.created_by
        where p.tenant_id = $1 and ($2 or exists (select 1 from class_teachers ct where ct.class_id = p.class_id and ct.user_id = $3)) order by p.day desc limit 200`, [x.p.tenantId, x.staff, x.p.userId])).rows,
  }));
}
