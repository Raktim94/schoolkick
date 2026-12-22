import { ApiError } from '../kernel.ts';
import type { Kernel } from '../kernel.ts';
import { bad, isoDay, shiftDay, str, todayIn, uuid } from '../validate.ts';

import { keepHistory, refuseStale } from './history.ts';

const STAFF_ROLES = ['owner', 'registrar', 'teacher', 'finance'] as const;
const HR = ['owner', 'registrar'] as const;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const STATUSES = ['present', 'absent', 'leave', 'half_day'];
const weekday = (d: string) => new Date(d + 'T00:00:00Z').getUTCDay();
/** Working days between two dates inclusive, skipping Sundays. Half a day counts as 0.5 when asked. */
const countDays = (from: string, to: string) => { let n = 0; for (let d = from; d <= to; d = shiftDay(d, 1)) if (weekday(d) !== 0) n++; return n; };

export function staffModule(k: Kernel) {
  k.secure('put', '/staff/:id/profile', [...HR], 'Set a staff member’s employee number, designation, department, phone and joining date', async (x) => {
    const id = uuid(x.param('id'), 'id'), b = await x.body();
    if (!(await x.q.query(`select 1 from users where id = $1 and tenant_id = $2 and roles && array['owner','registrar','teacher','finance']::text[]`, [id, x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'No such staff member');
    const opt = (v: unknown, f: string, max: number) => (v ? str(v, f, 1, max) : null);
    await refuseStale(x, 'staff_profiles', 'user_id', id, b.expectedUpdatedAt);
    const save = await keepHistory(x, 'staff', id);
    try {
      await x.q.query(`insert into staff_profiles (user_id, tenant_id, employee_no, designation, department, phone, joined_on) values ($1,$2,$3,$4,$5,$6,$7)
        on conflict (user_id) do update set employee_no = $3, designation = $4, department = $5, phone = $6, joined_on = $7, updated_at = now()`,
        [id, x.p.tenantId, opt(b.employeeNo, 'employeeNo', 40), opt(b.designation, 'designation', 80), opt(b.department, 'department', 80), opt(b.phone, 'phone', 30), b.joinedOn ? isoDay(b.joinedOn, 'joinedOn') : null]);
    } catch (e: any) { if (e.code === '23505') throw new ApiError(409, 'duplicate', 'That employee number is already used'); throw e; }
    await save();
    await x.audit('staff.profile', 'user', id);
    return { ok: true };
  });
  k.secure('get', '/staff', [...HR], 'Staff with their records', async ({ q, p }) => ({
    staff: (await q.query(
      `select u.id, u.name, u.email, u.roles, u.active, s.employee_no as "employeeNo", s.designation, s.department, s.phone, s.joined_on::text as "joinedOn", s.updated_at::text as "updatedAt"
         from users u left join staff_profiles s on s.user_id = u.id where u.tenant_id = $1 and u.roles && array['owner','registrar','teacher','finance']::text[]
           and ($2::uuid is null or u.campus_id = $2) order by u.name`, [p.tenantId, p.campusId ?? null])).rows,
  }));

  k.secure('post', '/leave/types', [...HR], 'Define a leave type with its yearly allowance', async ({ q, p, body, c }) => {
    const b = await body(), days = Number(b.annualDays);
    if (!(days >= 0 && days <= 366)) throw bad('annualDays must be between 0 and 366');
    const r = await q.query('insert into leave_types (tenant_id, name, annual_days) values ($1,$2,$3) on conflict do nothing returning id', [p.tenantId, str(b.name, 'name', 1, 60), days]);
    if (!r.rowCount) throw new ApiError(409, 'duplicate', 'That leave type already exists');
    return c.json({ id: r.rows[0].id }, 201);
  });
  const balances = async (q: any, tenantId: string, userId: string, year: string) =>
    (await q.query(
      `select t.id, t.name, t.annual_days::float8 as allowance, coalesce(sum(r.days) filter (where r.state = 'approved' and extract(year from r.from_day) = $3::int), 0)::float8 as used
         from leave_types t left join leave_requests r on r.type_id = t.id and r.user_id = $2 where t.tenant_id = $1 group by t.id order by t.name`, [tenantId, userId, year])).rows
      .map((r: any) => ({ ...r, remaining: r.allowance - r.used }));
  k.secure('get', '/leave/types', [...STAFF_ROLES], 'Leave types, with my remaining balance', async ({ q, p }) => ({ types: await balances(q, p.tenantId, p.userId, todayIn(p.timezone).slice(0, 4)) }));

  k.secure('post', '/leave/requests', [...STAFF_ROLES], 'Ask for leave (balance and overlaps are checked)', async ({ q, p, body, audit, c }) => {
    const b = await body(), from = isoDay(b.fromDay, 'fromDay'), to = isoDay(b.toDay, 'toDay');
    if (to < from) throw bad('toDay must not be before fromDay');
    if (from.slice(0, 4) !== to.slice(0, 4)) throw bad('Split leave that crosses a year end into two requests');
    const half = b.halfDay === true; if (half && from !== to) throw bad('A half day is a single day');
    const days = half ? 0.5 : countDays(from, to);
    if (days <= 0) throw bad('That range has no working days');
    const type = (await balances(q, p.tenantId, p.userId, from.slice(0, 4))).find((t: any) => t.id === b.typeId);
    if (!type) throw new ApiError(404, 'not_found', 'Leave type not found');
    if (days > type.remaining) throw new ApiError(409, 'balance', `Only ${type.remaining} day(s) of ${type.name} remain this year`);
    const clash = await q.query(`select 1 from leave_requests where user_id = $1 and state in ('requested','approved') and from_day <= $3 and to_day >= $2`, [p.userId, from, to]);
    if (clash.rowCount) throw new ApiError(409, 'overlap', 'You already have leave requested or approved on those days');
    const r = await q.query('insert into leave_requests (tenant_id, user_id, type_id, from_day, to_day, days, reason) values ($1,$2,$3,$4,$5,$6,$7) returning id', [p.tenantId, p.userId, type.id, from, to, days, str(b.reason, 'reason', 3, 300)]);
    await audit('leave.request', 'leave_request', r.rows[0].id, { days });
    return c.json({ id: r.rows[0].id, days }, 201);
  });
  k.secure('get', '/leave/requests', [...STAFF_ROLES], 'Leave requests: mine, or everyone’s for HR', async ({ q, p, staff, qs }) => ({
    requests: (await q.query(
      `select r.id, u.name as person, r.user_id as "userId", t.name as type, r.from_day::text as "fromDay", r.to_day::text as "toDay", r.days::float8 as days, r.reason, r.state, d.name as "decidedBy", r.decision_note as "decisionNote"
         from leave_requests r join users u on u.id = r.user_id join leave_types t on t.id = r.type_id left join users d on d.id = r.decided_by
        where r.tenant_id = $1 and ($2 or r.user_id = $3) and ($4::text is null or r.state = $4) order by r.created_at desc limit 200`, [p.tenantId, staff, p.userId, qs('state') ?? null])).rows,
  }));
  k.secure('post', '/leave/requests/:id/decide', [...HR], 'Approve or reject a request (never your own)', async ({ q, p, body, param, audit }) => {
    const b = await body(), to = String(b.decision);
    if (to !== 'approved' && to !== 'rejected') throw bad('decision must be approved or rejected');
    const r = (await q.query('select user_id, state, from_day::text as f, to_day::text as t from leave_requests where id::text = $1 and tenant_id = $2', [param('id'), p.tenantId])).rows[0];
    if (!r) throw new ApiError(404, 'not_found', 'Request not found');
    if (r.user_id === p.userId) throw new ApiError(403, 'own_request', 'Someone else must decide your own leave');
    if (r.state !== 'requested') throw new ApiError(409, 'bad_state', `This request is already ${r.state}`);
    await q.query('update leave_requests set state = $2, decided_by = $3, decision_note = $4, decided_at = now() where id::text = $1', [param('id'), to, p.userId, b.note ? str(b.note, 'note', 1, 300) : null]);
    await audit(`leave.${to}`, 'leave_request', param('id'));
    return { state: to };
  });
  k.secure('post', '/leave/requests/:id/cancel', [...STAFF_ROLES], 'Cancel my own request that has not been rejected', async ({ q, p, param, audit }) => {
    const r = await q.query(`update leave_requests set state = 'cancelled' where id::text = $1 and tenant_id = $2 and user_id = $3 and state in ('requested','approved') returning id`, [param('id'), p.tenantId, p.userId]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'No open request of yours with that id');
    await audit('leave.cancel', 'leave_request', param('id'));
    return { ok: true };
  });

  k.secure('put', '/staff/attendance', [...HR], 'Record staff attendance for a day (append-only; approved leave is pre-filled)', async ({ q, p, body, audit }) => {
    const b = await body(), day = isoDay(b.day, 'day'), marks = Array.isArray(b.marks) ? b.marks : [];
    if (day > todayIn(p.timezone)) throw bad('Attendance cannot be recorded for a future day');
    if (!marks.length || marks.length > 500) throw bad('marks must contain 1-500 entries');
    let saved = 0;
    for (const m of marks) {
      if (!STATUSES.includes(m.status)) throw bad(`status must be one of ${STATUSES.join(', ')}`);
      const uid = uuid(m.userId, 'userId');
      if (!(await q.query('select 1 from users where id = $1 and tenant_id = $2', [uid, p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'No such staff member');
      const cur = (await q.query('select status from staff_attendance where user_id = $1 and day = $2 order by id desc limit 1', [uid, day])).rows[0];
      if (cur?.status === m.status) continue;
      await q.query('insert into staff_attendance (tenant_id, user_id, day, status, actor_id) values ($1,$2,$3,$4,$5)', [p.tenantId, uid, day, m.status, p.userId]); saved++;
    }
    await audit('staff.attendance', 'day', day, { saved });
    return { saved };
  });
  k.secure('get', '/staff/attendance', [...HR], 'Staff attendance for a day with approved leave shown', async ({ q, p, qs }) => {
    const day = isoDay(qs('day') ?? todayIn(p.timezone), 'day');
    return { day, staff: (await q.query(
      `select u.id as "userId", u.name, a.status, exists (select 1 from leave_requests r where r.user_id = u.id and r.state = 'approved' and r.from_day <= $2 and r.to_day >= $2) as "onApprovedLeave"
         from users u left join lateral (select status from staff_attendance where user_id = u.id and day = $2 order by id desc limit 1) a on true
        where u.tenant_id = $1 and u.active and u.roles && array['owner','registrar','teacher','finance']::text[] order by u.name`, [p.tenantId, day])).rows };
  });

  k.secure('post', '/duty-roster', [...HR], 'Assign a duty (gate, bus, supervision) to a staff member', async ({ q, p, body, audit, c }) => {
    const b = await body(), s = String(b.startsAt), e = String(b.endsAt);
    if (!HHMM.test(s) || !HHMM.test(e) || e <= s) throw bad('startsAt and endsAt must be HH:MM with the end after the start');
    const r = await q.query(
      `insert into duty_rosters (tenant_id, user_id, day, starts_at, ends_at, duty, created_by) select $1, u.id, $3, $4, $5, $6, $7 from users u where u.id = $2 and u.tenant_id = $1 and u.roles && array['owner','registrar','teacher','finance']::text[] on conflict do nothing returning id`,
      [p.tenantId, uuid(b.userId, 'userId'), isoDay(b.day, 'day'), s, e, str(b.duty, 'duty', 1, 120), p.userId]);
    if (!r.rowCount) throw new ApiError(409, 'conflict', 'No such staff member, or they already have a duty starting then');
    await audit('duty.create', 'duty', r.rows[0].id);
    return c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/duty-roster', [...STAFF_ROLES], 'Duties in a date range (staff see their own; HR sees everyone)', async ({ q, p, staff, qs }) => {
    const from = isoDay(qs('from') ?? todayIn(p.timezone), 'from'), to = isoDay(qs('to') ?? shiftDay(from, 6), 'to');
    return { duties: (await q.query(
      `select d.id, u.name as person, d.day::text, to_char(d.starts_at, 'HH24:MI') as "startsAt", to_char(d.ends_at, 'HH24:MI') as "endsAt", d.duty
         from duty_rosters d join users u on u.id = d.user_id where d.tenant_id = $1 and d.day between $2 and $3 and ($4 or d.user_id = $5) order by d.day, d.starts_at`, [p.tenantId, from, to, staff, p.userId])).rows };
  });
}
