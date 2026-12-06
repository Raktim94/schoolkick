import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, isoDay, str, uuid } from '../validate.ts';

const STAFF = ['owner', 'registrar'] as const;

export function facultyModule(k: Kernel) {
  const limits = async (x: Ctx) => (await x.q.query('select max_hours::float8 as "maxHours", max_supervisions as "maxSupervisions" from workload_settings where tenant_id = $1', [x.p.tenantId])).rows[0] ?? { maxHours: 16, maxSupervisions: 8 };
  /** Contact hours and supervisions per teacher for one term, with a flag for anyone over the configured limits. */
  const load = async (x: Ctx, termId: string, onlyUser?: string) => {
    const lim = await limits(x);
    const rows = (await x.q.query(`select u.id as "userId", u.name,
        coalesce((select sum(h.contact_hours) from sections s join section_hours h on h.section_id = s.id where s.teacher_id = u.id and s.term_id::text = $2), 0)::float8 as hours,
        (select count(*)::int from sections s where s.teacher_id = u.id and s.term_id::text = $2) as sections,
        (select count(*)::int from supervisions v where v.supervisor_id = u.id and v.status = 'active') as supervisions
      from users u where u.tenant_id = $1 and u.active and ($3::uuid is null or u.id = $3) and exists (select 1 from sections s where s.teacher_id = u.id and s.term_id::text = $2 union all select 1 from supervisions v where v.supervisor_id = u.id and v.status = 'active') order by u.name`, [x.p.tenantId, termId, onlyUser ?? null])).rows;
    return { limits: lim, teachers: rows.map((r) => ({ ...r, overHours: r.hours > lim.maxHours, overSupervisions: r.supervisions > lim.maxSupervisions, warning: r.hours > lim.maxHours ? `Over the ${lim.maxHours} hour limit by ${Math.round((r.hours - lim.maxHours) * 10) / 10}` : r.supervisions > lim.maxSupervisions ? `More than ${lim.maxSupervisions} supervisions` : null })) };
  };
  k.secure('put', '/faculty/limits', ['owner'], 'Set the contact-hour and supervision limits that trigger a warning', async (x) => {
    const b = await x.body(), h = Number(b.maxHours), s = Number(b.maxSupervisions ?? 8);
    if (!(h >= 1 && h <= 80) || !Number.isInteger(s) || s < 0) throw bad('maxHours must be 1 to 80 and maxSupervisions a whole number');
    await x.q.query('insert into workload_settings (tenant_id, max_hours, max_supervisions) values ($1,$2,$3) on conflict (tenant_id) do update set max_hours = $2, max_supervisions = $3', [x.p.tenantId, h, s]);
    return { maxHours: h, maxSupervisions: s };
  });
  k.secure('put', '/faculty/sections/:id/hours', [...STAFF], 'Set a section’s weekly contact hours', async (x) => {
    const b = await x.body(), h = Number(b.contactHours);
    if (!(h >= 0 && h <= 40)) throw bad('contactHours must be 0 to 40');
    if (!(await x.q.query('select 1 from sections where id::text = $1 and tenant_id = $2', [uuid(x.param('id'), 'id'), x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'Section not found');
    await x.q.query('insert into section_hours (section_id, tenant_id, contact_hours) values ($1,$2,$3) on conflict (section_id) do update set contact_hours = $3', [x.param('id'), x.p.tenantId, h]);
    return { ok: true };
  });
  // Allocating a course section to a teacher: it succeeds, and tells you plainly if that pushes them over the limit.
  k.secure('post', '/faculty/allocate', [...STAFF], 'Allocate a course section to a teacher; the answer warns if they are now over the limit', async (x) => {
    const b = await x.body(), sec = (await x.q.query('select id, term_id from sections where id::text = $1 and tenant_id = $2', [uuid(b.sectionId, 'sectionId'), x.p.tenantId])).rows[0];
    if (!sec) throw new ApiError(404, 'not_found', 'Section not found');
    if (!(await x.q.query(`select 1 from users where id::text = $1 and tenant_id = $2 and active and ('teacher' = any(roles) or 'registrar' = any(roles) or 'owner' = any(roles))`, [uuid(b.teacherId, 'teacherId'), x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'Teacher not found');
    await x.q.query('update sections set teacher_id = $2 where id = $1', [sec.id, b.teacherId]);
    await x.audit('faculty.allocate', 'section', sec.id, { teacherId: b.teacherId });
    const mine = (await load(x, sec.term_id, String(b.teacherId))).teachers[0];
    return { ok: true, hours: mine?.hours ?? 0, warning: mine?.warning ?? null };
  });
  k.secure('get', '/faculty/workload', [...STAFF], 'Workload per teacher for a term, with warnings', async (x) => load(x, uuid(x.qs('termId'), 'termId')));
  k.secure('get', '/faculty/my-workload', ['teacher'], 'Your own workload for a term', async (x) => (await load(x, uuid(x.qs('termId'), 'termId'), x.p.userId)).teachers[0] ?? { hours: 0, sections: 0, supervisions: 0, warning: null });

  k.secure('post', '/faculty/supervisions', [...STAFF], 'Record a project, thesis or internship supervision', async (x) => {
    const b = await x.body();
    if (!['project', 'thesis', 'internship'].includes(String(b.kind))) throw bad('kind must be project, thesis or internship');
    const r = await x.q.query(`insert into supervisions (tenant_id, supervisor_id, learner_id, kind, title, started_on, created_by) select $1, u.id, l.id, $4, $5, $6, $7 from users u, learners l where u.id::text = $2 and u.tenant_id = $1 and l.id::text = $3 and l.tenant_id = $1 returning id`,
      [x.p.tenantId, uuid(b.supervisorId, 'supervisorId'), uuid(b.learnerId, 'learnerId'), b.kind, str(b.title, 'title', 3, 200), isoDay(b.startedOn, 'startedOn'), x.p.userId]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Supervisor or learner not found');
    const w = (await load(x, '00000000-0000-0000-0000-000000000000', String(b.supervisorId))).teachers[0];
    return x.c.json({ id: r.rows[0].id, warning: w?.overSupervisions ? w.warning : null }, 201);
  });
  k.secure('post', '/faculty/supervisions/:id/status', [...STAFF], 'Mark a supervision completed or withdrawn', async (x) => {
    const b = await x.body();
    if (!['completed', 'withdrawn'].includes(String(b.status))) throw bad('status must be completed or withdrawn');
    if (!(await x.q.query(`update supervisions set status = $3 where id::text = $1 and tenant_id = $2 and status = 'active' returning id`, [x.param('id'), x.p.tenantId, b.status])).rowCount) throw new ApiError(404, 'not_found', 'No active supervision with that id');
    return { ok: true };
  });
  k.secure('get', '/faculty/supervisions', [...STAFF, 'teacher'], 'Supervisions (teachers see their own)', async (x) => ({
    supervisions: (await x.q.query(`select v.id, u.name as supervisor, l.name as learner, v.kind, v.title, v.started_on::text as "startedOn", v.status from supervisions v join users u on u.id = v.supervisor_id join learners l on l.id = v.learner_id
      where v.tenant_id = $1 and ($2::boolean or v.supervisor_id = $3) order by v.started_on desc limit 200`, [x.p.tenantId, x.staff, x.p.userId])).rows }));

  k.secure('post', '/faculty/calendar', [...STAFF], 'Add a department calendar entry', async (x) => {
    const b = await x.body();
    return x.c.json({ id: (await x.q.query('insert into dept_events (tenant_id, department_id, title, on_day, note, created_by) values ($1,$2,$3,$4,$5,$6) returning id', [x.p.tenantId, b.departmentId ? uuid(b.departmentId, 'departmentId') : null, str(b.title, 'title', 2, 150), isoDay(b.onDay, 'onDay'), b.note ? str(b.note, 'note', 1, 300) : null, x.p.userId])).rows[0].id }, 201);
  });
  k.secure('get', '/faculty/calendar', [...STAFF, 'teacher'], 'Department calendar from today', async ({ q, p }) => ({
    events: (await q.query(`select e.id, e.title, e.on_day::text as "onDay", e.note, d.name as department from dept_events e left join departments d on d.id = e.department_id where e.tenant_id = $1 and e.on_day >= (now() at time zone $2)::date order by e.on_day limit 100`, [p.tenantId, p.timezone])).rows }));
  k.secure('post', '/faculty/minutes', [...STAFF], 'File meeting minutes (they cannot be edited afterwards)', async (x) => {
    const b = await x.body();
    return x.c.json({ id: (await x.q.query('insert into meeting_minutes (tenant_id, department_id, title, held_on, attendees, minutes, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [x.p.tenantId, b.departmentId ? uuid(b.departmentId, 'departmentId') : null, str(b.title, 'title', 2, 150), isoDay(b.heldOn, 'heldOn'), b.attendees ? str(b.attendees, 'attendees', 1, 500) : null, str(b.minutes, 'minutes', 3, 8000), x.p.userId])).rows[0].id }, 201);
  });
  k.secure('get', '/faculty/minutes', [...STAFF, 'teacher'], 'Meeting minutes, newest first', async ({ q, p }) => ({
    minutes: (await q.query(`select m.id, m.title, m.held_on::text as "heldOn", m.attendees, m.minutes, d.name as department from meeting_minutes m left join departments d on d.id = m.department_id where m.tenant_id = $1 order by m.held_on desc limit 100`, [p.tenantId])).rows }));
}
