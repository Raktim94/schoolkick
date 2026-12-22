import { ApiError, mustExist } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { enqueueForUsers } from '../notify.ts';
import { bad, isoDay, shiftDay, str, todayIn, uuid } from '../validate.ts';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const staff = ['owner', 'registrar'] as const;
const weekdayOf = (day: string) => ((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7) + 1;
const mondayOf = (day: string) => shiftDay(day, 1 - weekdayOf(day));
const CONFLICTS: Record<string, string> = { slot_class_free: 'That class already has a lesson in this period', slot_teacher_free: 'That teacher is already teaching in this period', slot_room_free: 'That room is already booked in this period' };

export function timetableModule(k: Kernel) {
  k.secure('post', '/timetable/periods', [...staff], 'Define a period (name, order, start and end time in school time)', async ({ q, p, body, audit, c }) => {
    const b = await body(), s = String(b.startsAt), e = String(b.endsAt), ord = Number(b.ordinal);
    if (!HHMM.test(s) || !HHMM.test(e) || e <= s) throw bad('startsAt and endsAt must be HH:MM with the end after the start');
    if (!Number.isInteger(ord) || ord < 1 || ord > 20) throw bad('ordinal must be 1-20');
    const r = await q.query('insert into periods (tenant_id, name, ordinal, starts_at, ends_at) values ($1,$2,$3,$4,$5) on conflict do nothing returning id', [p.tenantId, str(b.name, 'name', 1, 40), ord, s, e]);
    if (!r.rowCount) throw new ApiError(409, 'duplicate', 'A period with that number already exists');
    await audit('period.create', 'period', r.rows[0].id);
    return c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('post', '/timetable/rooms', [...staff], 'Add a room', async ({ q, p, body, c }) => {
    const r = await q.query('insert into rooms (tenant_id, name) values ($1,$2) on conflict do nothing returning id', [p.tenantId, str((await body()).name, 'name', 1, 60)]);
    if (!r.rowCount) throw new ApiError(409, 'duplicate', 'That room already exists');
    return c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/timetable/setup', ['owner', 'registrar', 'teacher'], 'Periods and rooms', async ({ q, p }) => ({
    periods: (await q.query('select id, name, ordinal, to_char(starts_at, \'HH24:MI\') as "startsAt", to_char(ends_at, \'HH24:MI\') as "endsAt" from periods where tenant_id = $1 order by ordinal', [p.tenantId])).rows,
    rooms: (await q.query('select id, name from rooms where tenant_id = $1 order by name', [p.tenantId])).rows,
  }));

  /** Add a slot. Conflicts surface as 409 from the database's own unique rules, so concurrent edits cannot slip through. */
  const addSlot = async (x: Ctx, b: Record<string, unknown>, startsOn: string) => {
    const cls = (await x.q.query('select year_id from classes where id = $1 and tenant_id = $2', [uuid(b.classId, 'classId'), x.p.tenantId])).rows[0];
    if (!cls?.year_id) throw bad('Put the class in an academic year first');
    const wd = Number(b.weekday);
    if (!Number.isInteger(wd) || wd < 1 || wd > 7) throw bad('weekday must be 1 (Monday) to 7 (Sunday)');
    try {
      const r = await x.q.query(
        `insert into timetable_slots (tenant_id, year_id, class_id, subject_id, teacher_id, room_id, period_id, weekday, starts_on, created_by)
         select $1, $2, $3, $4, u.id, $6, pe.id, $8, $9, $10 from users u, periods pe
          where u.id = $5 and u.tenant_id = $1 and 'teacher' = any(u.roles) and u.active and pe.id = $7 and pe.tenant_id = $1 returning id`,
        [x.p.tenantId, cls.year_id, b.classId, b.subjectId ? uuid(b.subjectId, 'subjectId') : null, uuid(b.teacherId, 'teacherId'), b.roomId ? uuid(b.roomId, 'roomId') : null, uuid(b.periodId, 'periodId'), wd, startsOn, x.p.userId]);
      if (!r.rowCount) throw new ApiError(404, 'not_found', 'Teacher or period not found');
      return r.rows[0].id as string;
    } catch (e: any) { if (e.code === '23505') throw new ApiError(409, 'conflict', CONFLICTS[e.constraint] ?? 'That slot conflicts with an existing lesson'); throw e; }
  };
  k.secure('post', '/timetable/slots', [...staff], 'Schedule a lesson: class, teacher, period, weekday and optional room', async (x) => {
    const id = await addSlot(x, await x.body(), todayIn(x.p.timezone));
    await x.audit('timetable.add', 'slot', id);
    return x.c.json({ id }, 201);
  });
  // Changing a lesson never edits history: the old slot ends yesterday, a new one starts today, and both stay readable.
  k.secure('post', '/timetable/slots/:id/replace', [...staff], 'Change a lesson (ends the old slot, starts a new one)', async (x) => {
    const old = (await x.q.query('select * from timetable_slots where id::text = $1 and tenant_id = $2 and ended_on is null', [x.param('id'), x.p.tenantId])).rows[0];
    if (!old) throw new ApiError(404, 'not_found', 'No current slot with that id');
    const today = todayIn(x.p.timezone), b = { classId: old.class_id, subjectId: old.subject_id, teacherId: old.teacher_id, roomId: old.room_id, periodId: old.period_id, weekday: old.weekday, ...(await x.body()) };
    await x.q.query('update timetable_slots set ended_on = $2 where id = $1', [old.id, shiftDay(today, -1)]);
    const id = await addSlot(x, b, today);
    await x.audit('timetable.replace', 'slot', id, { replaced: old.id });
    return x.c.json({ id }, 201);
  });
  k.secure('post', '/timetable/slots/:id/end', [...staff], 'Remove a lesson from the timetable from today (history is kept)', async (x) => {
    const r = await x.q.query('update timetable_slots set ended_on = $3 where id::text = $1 and tenant_id = $2 and ended_on is null returning id', [x.param('id'), x.p.tenantId, shiftDay(todayIn(x.p.timezone), -1)]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'No current slot with that id');
    await x.audit('timetable.end', 'slot', x.param('id'));
    return { ok: true };
  });

  k.secure('post', '/timetable/slots/:id/substitute', [...staff], 'One-day substitution or cancellation; the people affected are notified', async (x) => {
    const b = await x.body(), day = isoDay(b.day, 'day'), reason = str(b.reason, 'reason', 3, 200);
    const slot = (await x.q.query('select * from timetable_slots where id::text = $1 and tenant_id = $2', [x.param('id'), x.p.tenantId])).rows[0];
    if (!slot) throw new ApiError(404, 'not_found', 'Slot not found');
    if (weekdayOf(day) !== slot.weekday || day < slot.starts_on || (slot.ended_on && day > slot.ended_on)) throw bad('That lesson does not run on that date');
    if ((await x.q.query('select 1 from holidays h join classes c on c.year_id = h.year_id where c.id = $1 and h.day = $2', [slot.class_id, day])).rowCount) throw bad('That day is a holiday');
    const sub = b.substituteId ? uuid(b.substituteId, 'substituteId') : null;
    if (sub) {
      if (!(await x.q.query(`select 1 from users where id = $1 and tenant_id = $2 and 'teacher' = any(roles) and active`, [sub, x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'Substitute teacher not found');
      const busy = await x.q.query(
        `select 1 from timetable_slots s where s.tenant_id = $1 and s.period_id = $2 and s.weekday = $3 and s.starts_on <= $4 and (s.ended_on is null or s.ended_on >= $4) and s.id <> $6 and s.teacher_id = $5
            and not exists (select 1 from substitutions z where z.slot_id = s.id and z.day = $4)
         union all select 1 from substitutions z join timetable_slots s on s.id = z.slot_id where z.tenant_id = $1 and z.day = $4 and s.period_id = $2 and z.substitute_id = $5`, [x.p.tenantId, slot.period_id, slot.weekday, day, sub, slot.id]);
      if (busy.rowCount) throw new ApiError(409, 'conflict', 'That teacher is already teaching in this period on that day');
    }
    const r = await x.q.query('insert into substitutions (tenant_id, slot_id, day, substitute_id, reason, created_by) values ($1,$2,$3,$4,$5,$6) on conflict do nothing returning id', [x.p.tenantId, slot.id, day, sub, reason, x.p.userId]);
    if (!r.rowCount) throw new ApiError(409, 'duplicate', 'This lesson already has a substitution on that day');
    await enqueueForUsers(x.q, x.p.tenantId, [slot.teacher_id, ...(sub ? [sub] : [])], 'substitution', `sub:${r.rows[0].id}`);
    await x.audit('timetable.substitute', 'slot', slot.id, { day, substitute: sub, reason });
    return x.c.json({ id: r.rows[0].id }, 201);
  });

  /** The week (Mon-Sun) for a set of slots, with substitutions, cancellations and holidays applied. */
  const week = async (x: Ctx, where: string, args: unknown[], weekOf: string | undefined) => {
    const monday = mondayOf(weekOf ? isoDay(weekOf, 'week') : todayIn(x.p.timezone)), sunday = shiftDay(monday, 6);
    const slots = (await x.q.query(
      `select s.id, s.weekday, s.starts_on::text as "startsOn", s.ended_on::text as "endedOn", s.teacher_id as "teacherId", t.name as teacher, c.name as class, c.id as "classId", sj.name as subject, r.name as room,
              pe.name as period, pe.ordinal, to_char(pe.starts_at, 'HH24:MI') as "startsAt", to_char(pe.ends_at, 'HH24:MI') as "endsAt", c.year_id as "yearId"
         from timetable_slots s join users t on t.id = s.teacher_id join classes c on c.id = s.class_id join periods pe on pe.id = s.period_id left join subjects sj on sj.id = s.subject_id left join rooms r on r.id = s.room_id
        where s.tenant_id = $1 and s.starts_on <= $2 and (s.ended_on is null or s.ended_on >= $3) and ${where} order by s.weekday, pe.ordinal`, [x.p.tenantId, sunday, monday, ...args])).rows;
    const subs = (await x.q.query(`select z.slot_id, z.day::text, z.reason, z.substitute_id, u.name as substitute from substitutions z left join users u on u.id = z.substitute_id where z.tenant_id = $1 and z.day between $2 and $3`, [x.p.tenantId, monday, sunday])).rows;
    const hol = (await x.q.query('select year_id, day::text, name from holidays where tenant_id = $1 and day between $2 and $3', [x.p.tenantId, monday, sunday])).rows;
    const days = Array.from({ length: 7 }, (_, i) => {
      const day = shiftDay(monday, i);
      const lessons = slots.filter((s) => s.weekday === i + 1 && s.startsOn <= day && (!s.endedOn || s.endedOn >= day)).map((s) => {
        const h = hol.find((h) => h.year_id === s.yearId && h.day === day), z = subs.find((z) => z.slot_id === s.id && z.day === day);
        const { yearId: _y, startsOn: _s, endedOn: _e, ...rest } = s;
        return { ...rest, day, status: h ? 'holiday' : z ? (z.substitute_id ? 'substituted' : 'cancelled') : 'scheduled', holiday: h?.name ?? null, substitute: z?.substitute ?? null, substituteId: z?.substitute_id ?? null, reason: z?.reason ?? null };
      });
      return { day, weekday: i + 1, lessons };
    });
    return { week: monday, days };
  };
  k.secure('get', '/timetable/mine', ['teacher', 'owner', 'registrar'], 'My week: lessons I teach, plus substitutions I cover', async (x) => {
    const w = await week(x, 'true', [], x.qs('week'));
    const mine = (l: any) => l.teacherId === x.p.userId || l.substituteId === x.p.userId;
    return { ...w, days: w.days.map((d) => ({ ...d, lessons: d.lessons.filter((l: any) => (l.status === 'substituted' ? l.substituteId === x.p.userId || l.teacherId === x.p.userId : mine(l))) })) };
  });
  k.secure('get', '/timetable/class/:id', ['owner', 'registrar', 'teacher'], 'A class’s week', async (x) => (await mustExist(x, 'classes', x.param('id'), 'Class'), week(x, 's.class_id::text = $4', [x.param('id')], x.qs('week'))));
  k.secure('get', '/timetable/child/:learnerId', ['guardian'], 'The week for a linked child', async (x) => {
    if (!(await x.q.query('select 1 from guardianships where user_id = $1 and learner_id::text = $2', [x.p.userId, x.param('learnerId')])).rowCount) throw new ApiError(404, 'not_found', 'Not found');
    return week(x, 's.class_id in (select class_id from enrollments where learner_id::text = $4)', [x.param('learnerId')], x.qs('week'));
  });

  // Lesson-level attendance (optional). The teacher of record, or today's substitute, may take it; it never touches whole-day attendance.
  const lessonFor = async (x: Ctx, day: string) => {
    const s = (await x.q.query('select * from timetable_slots where id::text = $1 and tenant_id = $2', [x.param('id'), x.p.tenantId])).rows[0];
    if (!s || weekdayOf(day) !== s.weekday) throw new ApiError(404, 'not_found', 'No such lesson on that date');
    const z = (await x.q.query('select substitute_id from substitutions where slot_id = $1 and day = $2', [s.id, day])).rows[0];
    const owner = z ? z.substitute_id : s.teacher_id;
    if (!x.staff && owner !== x.p.userId) throw new ApiError(403, 'forbidden', 'You are not teaching this lesson on that day');
    return s;
  };
  k.secure('put', '/timetable/slots/:id/attendance', ['owner', 'registrar', 'teacher'], 'Record lesson attendance for a day', async (x) => {
    const b = await x.body(), day = isoDay(b.day, 'day'); const s = await lessonFor(x, day);
    const marks = Array.isArray(b.marks) ? b.marks : []; if (!marks.length || marks.length > 500) throw bad('marks must contain 1-500 entries');
    let saved = 0;
    for (const m of marks) {
      if (!['present', 'absent', 'late', 'excused'].includes(m.status)) throw bad('status must be present, absent, late or excused');
      const lid = uuid(m.learnerId, 'learnerId');
      if (!(await x.q.query('select 1 from enrollments where class_id = $1 and learner_id = $2', [s.class_id, lid])).rowCount) throw bad('Learner is not in this class');
      const cur = (await x.q.query('select status from session_attendance where slot_id = $1 and day = $2 and learner_id = $3 order by id desc limit 1', [s.id, day, lid])).rows[0];
      if (cur?.status === m.status) continue;
      await x.q.query('insert into session_attendance (tenant_id, slot_id, day, learner_id, status, actor_id) values ($1,$2,$3,$4,$5,$6)', [x.p.tenantId, s.id, day, lid, m.status, x.p.userId]); saved++;
    }
    return { saved };
  });
}
