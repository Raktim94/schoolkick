import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { toCsv } from '../csv.ts';
import { enqueueForUsers } from '../notify.ts';
import { stash } from './recycle.ts';
import { bad, isoDay, shiftDay, str, todayIn, uuid } from '../validate.ts';

const MONEY = ['owner', 'finance'] as const;
const STAFF = ['owner', 'registrar'] as const;
type Table = { columns: string[]; rows: (string | number | null)[][] };

export function reportsModule(k: Kernel) {
  /** Unpaid, un-voided invoices past their due date, aged from the due date. */
  const defaulters = async (x: Ctx, params: Record<string, unknown>): Promise<Table> => {
    const today = todayIn(x.p.timezone), min = Number(params.minDays ?? 1);
    const rows = (await x.q.query(
      `select l.name, l.external_id, i.number, i.currency, (i.amount_minor - coalesce((select sum(p.amount_minor) from payments p where p.invoice_id = i.id and p.status = 'settled'), 0))::float8 as due, i.due_date::text as due_date, ($2::date - i.due_date)::int as days
         from invoices i join learners l on l.id = i.learner_id left join invoice_voids v on v.invoice_id = i.id
        where i.tenant_id = $1 and v.invoice_id is null and i.due_date < $2 and ($2::date - i.due_date) >= $3
          and i.amount_minor > coalesce((select sum(p.amount_minor) from payments p where p.invoice_id = i.id and p.status = 'settled'), 0) order by days desc, l.name`, [x.p.tenantId, today, min])).rows;
    return { columns: ['learner', 'student_id', 'invoice', 'currency', 'due_minor', 'due_date', 'days_overdue', 'age_band'],
      rows: rows.map((r) => [r.name, r.external_id, r.number, r.currency, r.due, r.due_date, r.days, r.days <= 30 ? '1-30' : r.days <= 60 ? '31-60' : '61+']) };
  };
  /** Attendance rate per class over a date range. A day counts once per learner (latest mark); present and late count as attended. */
  const attendance = async (x: Ctx, params: Record<string, unknown>): Promise<Table> => {
    const to = params.to ? isoDay(params.to, 'to') : todayIn(x.p.timezone), from = params.from ? isoDay(params.from, 'from') : shiftDay(to, -29), threshold = Number(params.thresholdPercent ?? 90);
    const rows = (await x.q.query(
      `select c.name as class, l.name, l.external_id, count(*)::int as days, count(*) filter (where z.status in ('present','late'))::int as attended
         from classes c join enrollments e on e.class_id = c.id join learners l on l.id = e.learner_id and not l.archived
         join lateral (select distinct on (day) day, status from attendance_events where learner_id = l.id and class_id = c.id and day between $2 and $3 order by day, id desc) z on true
        where c.tenant_id = $1 group by c.name, l.id order by c.name, l.name`, [x.p.tenantId, from, to])).rows;
    return { columns: ['class', 'learner', 'student_id', 'days_marked', 'attended', 'percent', 'below_threshold'],
      rows: rows.map((r) => { const pct = Math.round((r.attended / r.days) * 1000) / 10; return [r.class, r.name, r.external_id, r.days, r.attended, pct, pct < threshold ? 'yes' : 'no']; }) };
  };
  const enrolment = async (x: Ctx): Promise<Table> => {
    const rows = (await x.q.query(
      `select c.name as class, coalesce(y.name, '') as year, count(e.learner_id)::int as learners, count(*) filter (where p.gender = 'female')::int as female, count(*) filter (where p.gender = 'male')::int as male
         from classes c left join academic_years y on y.id = c.year_id left join enrollments e on e.class_id = c.id left join learner_profiles p on p.learner_id = e.learner_id where c.tenant_id = $1 group by c.id, y.name order by y.name, c.name`, [x.p.tenantId])).rows;
    return { columns: ['class', 'year', 'learners', 'female', 'male'], rows: rows.map((r) => [r.class, r.year, r.learners, r.female, r.male]) };
  };
  const KINDS: Record<string, { roles: readonly string[]; run: (x: Ctx, p: Record<string, unknown>) => Promise<Table> }> = {
    defaulters: { roles: MONEY, run: defaulters }, attendance: { roles: STAFF, run: attendance }, enrolment: { roles: STAFF, run: (x) => enrolment(x) },
  };
  const run = async (x: Ctx, kind: string, params: Record<string, unknown>) => {
    const def = KINDS[kind]; if (!def) throw bad(`kind must be one of ${Object.keys(KINDS).join(', ')}`);
    if (!def.roles.some((r) => x.p.roles.includes(r as never))) throw new ApiError(403, 'forbidden', 'Your role cannot run this report');
    return def.run(x, params);
  };
  const send = (x: Ctx, t: Table, kind: string) => {
    if (x.qs('format') === 'csv') return new Response(toCsv([t.columns, ...t.rows]), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${kind}.csv"` } });
    return t;
  };
  const params = (x: Ctx) => Object.fromEntries(['minDays', 'from', 'to', 'thresholdPercent'].filter((n) => x.qs(n)).map((n) => [n, x.qs(n)]));

  k.secure('get', '/reports/run/:kind', [...MONEY, 'registrar'], 'Run a report (defaulters, attendance, enrolment). Add ?format=csv to download', async (x) => {
    const kind = x.param('kind'), t = await run(x, kind, params(x));
    await x.audit('report.run', 'report', kind, { format: x.qs('format') ?? 'json' });
    return send(x, t, kind);
  });
  k.secure('post', '/reports/saved', [...MONEY, 'registrar'], 'Save a report with its parameters', async (x) => {
    const b = await x.body(), kind = String(b.kind), p = typeof b.params === 'object' && b.params && !Array.isArray(b.params) ? b.params as Record<string, unknown> : {};
    if (!KINDS[kind]) throw bad('Unknown report kind');
    if (!KINDS[kind]!.roles.some((r) => x.p.roles.includes(r as never))) throw new ApiError(403, 'forbidden', 'Your role cannot save this report');
    const r = await x.q.query('insert into saved_reports (tenant_id, name, kind, params, created_by) values ($1,$2,$3,$4,$5) on conflict do nothing returning id', [x.p.tenantId, str(b.name, 'name', 1, 80), kind, JSON.stringify(p), x.p.userId]);
    if (!r.rowCount) throw new ApiError(409, 'duplicate', 'A saved report with that name exists');
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/reports/saved', [...MONEY, 'registrar'], 'Saved reports you may run', async (x) => ({
    reports: (await x.q.query('select id, name, kind, params, coalesce(schedule, \'off\') as schedule from saved_reports where tenant_id = $1 order by name', [x.p.tenantId])).rows.filter((r) => KINDS[r.kind]!.roles.some((ro) => x.p.roles.includes(ro as never))),
  }));
  k.secure('get', '/reports/saved/:id/run', [...MONEY, 'registrar'], 'Run a saved report', async (x) => {
    const r = (await x.q.query('select kind, params from saved_reports where id::text = $1 and tenant_id = $2', [x.param('id'), x.p.tenantId])).rows[0];
    if (!r) throw new ApiError(404, 'not_found', 'Saved report not found');
    const t = await run(x, r.kind, r.params);
    await x.audit('report.run', 'report', r.kind, { saved: x.param('id') });
    return send(x, t, r.kind);
  });
  k.secure('post', '/reports/saved/:id/schedule', [...MONEY, 'registrar'], 'Get a reminder (not the data) weekly or monthly that a saved report is ready; "off" stops it', async (x) => {
    const v = (await x.body()).schedule, sched = v === 'off' ? null : v;
    if (sched !== null && sched !== 'weekly' && sched !== 'monthly') throw bad('schedule must be weekly, monthly or off');
    const r = await x.q.query('update saved_reports set schedule = $3, last_notified_on = null where id::text = $1 and tenant_id = $2 and created_by = $4 returning id', [x.param('id'), x.p.tenantId, sched, x.p.userId]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Only the person who saved a report can schedule it');
    await x.audit('report.schedule', 'report', x.param('id'), { schedule: sched });
    return { ok: true };
  });
  k.secure('post', '/reports/saved/:id/delete', [...MONEY, 'registrar'], 'Delete a saved report. It can be put back from the recycle bin or with Undo', async (x) => {
    const r = (await x.q.query('select id, name from saved_reports where id::text = $1 and tenant_id = $2 and (created_by = $3 or $4)', [x.param('id'), x.p.tenantId, x.p.userId, x.p.roles.includes('owner')])).rows[0];
    if (!r) throw new ApiError(404, 'not_found', 'Not found, or not yours to delete');
    const rec = await stash(x, 'saved_report', r.name, { saved_reports: { col: 'id', val: r.id } });
    await x.q.query('delete from saved_reports where id = $1', [r.id]);
    await x.audit('report.delete', 'saved_report', r.id);
    return { ok: true, ...rec };
  });

  // A regulator-style learner register. Contains personal data, so only owners and registrars get it, and every download is audited.
  k.secure('get', '/reports/learner-register.csv', [...STAFF], 'Learner register CSV for board or regulator submissions (audited)', async (x) => {
    const rows = (await x.q.query(
      `select l.external_id, l.name, p.dob::text as dob, p.gender, coalesce(string_agg(distinct c.name, '; '), '') as classes, coalesce(string_agg(distinct g.email, '; '), '') as guardians
         from learners l left join learner_profiles p on p.learner_id = l.id left join enrollments e on e.learner_id = l.id left join classes c on c.id = e.class_id
         left join guardianships gs on gs.learner_id = l.id left join users g on g.id = gs.user_id where l.tenant_id = $1 and not l.archived group by l.id, p.dob, p.gender order by l.name`, [x.p.tenantId])).rows;
    await x.audit('report.learner_register', 'report', 'learner-register', { rows: rows.length });
    return new Response(toCsv([['student_id', 'name', 'date_of_birth', 'gender', 'classes', 'guardian_emails'], ...rows.map((r) => [r.external_id, r.name, r.dob, r.gender, r.classes, r.guardians])]), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="learner-register.csv"' } });
  });
}

/** Worker: remind the owner of each due schedule. The notice carries no data; running the report still needs sign-in and the right role. */
export async function sendDueReportReminders(db: import('../db.ts').Db): Promise<number> {
  const c = await db.connect();
  let n = 0;
  try {
    await c.query('begin');
    const due = (await c.query(`select id, tenant_id, created_by from saved_reports where schedule is not null and (last_notified_on is null
        or last_notified_on <= current_date - (case schedule when 'weekly' then interval '7 days' else interval '1 month' end)) for update skip locked limit 50`)).rows;
    for (const r of due) {
      await c.query(`set local role campusos_app; select set_config('app.tenant_id', '${r.tenant_id}', true)`);
      await enqueueForUsers(c, r.tenant_id, [r.created_by], 'report_ready', `report:${r.id}:${new Date().toISOString().slice(0, 10)}`);
      await c.query('update saved_reports set last_notified_on = current_date where id = $1', [r.id]);
      await c.query('reset role'); n++;
    }
    await c.query('commit');
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
  return n;
}
