import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { gradeFor } from '../grading.ts';
import type { Band } from '../grading.ts';
import { stash } from './recycle.ts';
import { bad, isoDay, str, uuid } from '../validate.ts';

const STAFF = ['owner', 'registrar'] as const;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const CLASH: Record<string, string> = {
  exam_sessions_class_id_during_excl: 'That class already has an exam at an overlapping time',
  exam_sessions_room_id_during_excl: 'That room is already booked at an overlapping time',
  exam_seats_learner_id_during_excl: 'A learner would have two exams at the same time (for example an elective)',
  exam_invigilators_user_id_during_excl: 'That invigilator is already invigilating at an overlapping time',
};
const clash = (e: any): never => { if (e.code === '23P01') throw new ApiError(409, 'clash', CLASH[e.constraint] ?? 'That clashes with something already scheduled'); throw e; };

export function examScheduleModule(k: Kernel) {
  const sessionOf = async (x: Ctx, id: string) => {
    const s = (await x.q.query(`select s.*, r.capacity, r.name as room from exam_sessions s left join rooms r on r.id = s.room_id where s.id::text = $1 and s.tenant_id = $2`, [id, x.p.tenantId])).rows[0];
    if (!s) throw new ApiError(404, 'not_found', 'Exam session not found');
    return s;
  };

  k.secure('put', '/rooms/:id/capacity', [...STAFF], 'Set how many seats a room has', async (x) => {
    const cap = Number((await x.body()).capacity);
    if (!Number.isInteger(cap) || cap < 1 || cap > 5000) throw bad('capacity must be a whole number of seats');
    const r = await x.q.query('update rooms set capacity = $3 where id::text = $1 and tenant_id = $2 returning id', [x.param('id'), x.p.tenantId, cap]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Room not found');
    return { ok: true };
  });

  k.secure('post', '/exam-sessions', [...STAFF], 'Schedule an exam for a class in a room; clashes are refused by the database', async (x) => {
    const b = await x.body(), s = String(b.startsAt), e = String(b.endsAt);
    if (!HHMM.test(s) || !HHMM.test(e) || e <= s) throw bad('startsAt and endsAt must be HH:MM with the end after the start');
    try {
      const r = await x.q.query(
        `insert into exam_sessions (tenant_id, name, class_id, subject_id, room_id, day, starts_at, ends_at, created_by)
         select $1,$2,c.id,s.id,$5,$6,$7,$8,$9 from classes c, subjects s where c.id = $3 and c.tenant_id = $1 and s.id = $4 and s.tenant_id = $1 returning id`,
        [x.p.tenantId, str(b.name, 'name', 1, 120), uuid(b.classId, 'classId'), uuid(b.subjectId, 'subjectId'), b.roomId ? uuid(b.roomId, 'roomId') : null, isoDay(b.day, 'day'), s, e, x.p.userId]);
      if (!r.rowCount) throw new ApiError(404, 'not_found', 'Class or subject not found');
      await x.audit('examsession.create', 'exam_session', r.rows[0].id);
      return x.c.json({ id: r.rows[0].id }, 201);
    } catch (err: any) { return clash(err); }
  });
  k.secure('get', '/exam-sessions', ['owner', 'registrar', 'teacher'], 'Exam timetable (teachers: exams they invigilate or for their classes)', async (x) => ({
    sessions: (await x.q.query(
      `select s.id, s.name, s.day::text, to_char(s.starts_at, 'HH24:MI') as "startsAt", to_char(s.ends_at, 'HH24:MI') as "endsAt", c.name as class, s.class_id as "classId", sub.name as subject, r.name as room, r.capacity,
              (select count(*)::int from exam_seats e where e.session_id = s.id) as seated,
              coalesce((select array_agg(u.name order by u.name) from exam_invigilators i join users u on u.id = i.user_id where i.session_id = s.id), '{}') as invigilators
         from exam_sessions s join classes c on c.id = s.class_id join subjects sub on sub.id = s.subject_id left join rooms r on r.id = s.room_id
        where s.tenant_id = $1 and ($2 or exists (select 1 from class_teachers ct where ct.class_id = s.class_id and ct.user_id = $3) or exists (select 1 from exam_invigilators i where i.session_id = s.id and i.user_id = $3))
        order by s.day, s.starts_at`, [x.p.tenantId, x.staff, x.p.userId])).rows,
  }));
  k.secure('post', '/exam-sessions/:id/remove', [...STAFF], 'Remove an exam from the timetable (seats and invigilators go with it). It can be put back from the recycle bin or with Undo', async (x) => {
    const s = await sessionOf(x, x.param('id'));
    const rec = await stash(x, 'exam_session', `${s.name} (${String(s.day).slice(0, 10)})`, { exam_sessions: { col: 'id', val: s.id }, exam_seats: { col: 'session_id', val: s.id }, exam_invigilators: { col: 'session_id', val: s.id } });
    await x.q.query('delete from exam_seats where session_id = $1', [s.id]); await x.q.query('delete from exam_invigilators where session_id = $1', [s.id]); await x.q.query('delete from exam_sessions where id = $1', [s.id]);
    await x.audit('examsession.remove', 'exam_session', s.id);
    return { ok: true, ...rec };
  });

  /** Seat everyone in the class, in name order, once. Refused if the room is too small or any learner would clash. */
  k.secure('post', '/exam-sessions/:id/seating', [...STAFF], 'Allocate seats to the class (needs a room with a capacity)', async (x) => {
    const s = await sessionOf(x, x.param('id'));
    if (!s.room_id || !s.capacity) throw new ApiError(409, 'no_room', 'Give the exam a room that has a seat capacity first');
    if ((await x.q.query('select 1 from exam_seats where session_id = $1', [s.id])).rowCount) throw new ApiError(409, 'already_seated', 'Seats are already allocated. Remove the exam to start again.');
    const roster = (await x.q.query('select l.id from enrollments e join learners l on l.id = e.learner_id and not l.archived where e.class_id = $1 order by l.name', [s.class_id])).rows;
    if (roster.length > s.capacity) throw new ApiError(409, 'capacity', `${s.room} has ${s.capacity} seats but ${roster.length} learners are enrolled`);
    try {
      for (const [i, l] of roster.entries()) await x.q.query('insert into exam_seats (session_id, tenant_id, learner_id, seat_no, during) values ($1,$2,$3,$4,$5)', [s.id, x.p.tenantId, l.id, i + 1, s.during]);
    } catch (err: any) { return clash(err); }
    await x.audit('examsession.seat', 'exam_session', s.id, { seated: roster.length });
    return { seated: roster.length };
  });
  k.secure('get', '/exam-sessions/:id/seating', ['owner', 'registrar', 'teacher'], 'Seating plan', async (x) => {
    const s = await sessionOf(x, x.param('id'));
    return { session: { id: s.id, name: s.name, room: s.room }, seats: (await x.q.query('select e.seat_no as "seatNo", l.name, l.external_id as "studentId" from exam_seats e join learners l on l.id = e.learner_id where e.session_id = $1 order by e.seat_no', [s.id])).rows };
  });
  k.secure('post', '/exam-sessions/:id/invigilators', [...STAFF], 'Assign an invigilator (cannot be in two places at once)', async (x) => {
    const s = await sessionOf(x, x.param('id')), uid = uuid((await x.body()).userId, 'userId');
    try {
      const r = await x.q.query(`insert into exam_invigilators (session_id, tenant_id, user_id, during) select $1,$2,u.id,$4 from users u where u.id = $3 and u.tenant_id = $2 and u.active and 'teacher' = any(u.roles) returning user_id`, [s.id, x.p.tenantId, uid, s.during]);
      if (!r.rowCount) throw new ApiError(404, 'not_found', 'No active teacher with that id');
    } catch (err: any) { if (err.code === '23505') throw new ApiError(409, 'duplicate', 'Already assigned'); return clash(err); }
    await x.audit('examsession.invigilator', 'exam_session', s.id, { userId: uid });
    return { ok: true };
  });

  /**
   * Results analytics from RELEASED assessments only. One row per learner per subject is not needed here: we work per assessment,
   * so the numbers can be reproduced from the mark sheets. Pass mark is a parameter (default 40%).
   */
  k.secure('get', '/analytics/results', ['owner', 'registrar'], 'Pass rate, grade spread, subject averages, top and bottom for a class and term, with the previous term', async (x) => {
    const classId = uuid(x.qs('classId'), 'classId'), term = x.qs('termId') ? uuid(x.qs('termId'), 'termId') : null, pass = Number(x.qs('passMark') ?? 40);
    if (!(pass >= 0 && pass <= 100)) throw bad('passMark must be 0-100');
    const compute = async (termId: string | null) => {
      const rows = (await x.q.query(
        `select a.id as aid, s.name as subject, a.max_marks::float8 as max, g.bands, l.id as lid, l.name, m.status, m.score::float8 as score
           from assessments a join subjects s on s.id = a.subject_id join grading_schemes g on g.id = a.scheme_id join enrollments e on e.class_id = a.class_id join learners l on l.id = e.learner_id
           join lateral (select status, score from mark_entries where assessment_id = a.id and learner_id = l.id order by id desc limit 1) m on true
          where a.tenant_id = $1 and a.class_id = $2 and a.state = 'released' and a.term_id is not distinct from $3`, [x.p.tenantId, classId, termId])).rows;
      const scored = rows.filter((r) => r.status === 'scored').map((r) => ({ ...r, pct: (r.score / r.max) * 100 }));
      const bySubject = new Map<string, number[]>(), grades: Record<string, number> = {}, byLearner = new Map<string, { name: string; pcts: number[] }>();
      type Row = { lid: string; name: string; subject: string; pct: number; bands: Band[] };
      for (const r of scored as Row[]) {
        bySubject.set(r.subject, [...(bySubject.get(r.subject) ?? []), r.pct]);
        const gr = gradeFor(r.pct, r.bands); grades[gr] = (grades[gr] ?? 0) + 1;
        const l = byLearner.get(r.lid) ?? { name: r.name, pcts: [] }; l.pcts.push(r.pct); byLearner.set(r.lid, l);
      }
      const avg = (a: number[]) => Math.round((a.reduce((p, c) => p + c, 0) / a.length) * 10) / 10;
      const ranked = [...byLearner.values()].map((l) => ({ name: l.name, percent: avg(l.pcts) })).sort((a, b) => b.percent - a.percent || a.name.localeCompare(b.name));
      return { assessments: new Set(rows.map((r) => r.aid)).size, entries: scored.length,
        passRate: scored.length ? Math.round((scored.filter((r) => r.pct >= pass).length / scored.length) * 1000) / 10 : null, gradeDistribution: grades,
        subjectAverages: [...bySubject].map(([subject, p]) => ({ subject, average: avg(p) })).sort((a, b) => a.subject.localeCompare(b.subject)), top: ranked.slice(0, 5), bottom: ranked.slice(-5).reverse() };
    };
    const current = await compute(term);
    let previous = null;
    if (term) {
      const prev = (await x.q.query(`select t.id from terms t join terms cur on cur.id = $2 and cur.year_id = t.year_id where t.tenant_id = $1 and t.ends_on < cur.starts_on order by t.ends_on desc limit 1`, [x.p.tenantId, term])).rows[0];
      if (prev) previous = { termId: prev.id, ...(await compute(prev.id)) };
    }
    return { passMark: pass, current, previous, basis: 'Released marks only. Absent and exempt entries are left out; missing counts as zero in report cards but is not an exam attempt here.' };
  });
}
