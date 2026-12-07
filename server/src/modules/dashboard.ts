import type { Ctx, Kernel } from '../kernel.ts';
import type { Mailer } from '../mail.ts';
import { shiftDay, todayIn } from '../validate.ts';

const n = async (x: Ctx, sql: string, args: unknown[] = []) => Number((await x.q.query(sql, [x.p.tenantId, ...args])).rows[0]?.n ?? 0);

/** One call per role so each dashboard answers its own question. Every figure is a count or sum the user can click through to. */
export function dashboardModule(k: Kernel, mailer: Mailer) {
  const money = async (x: Ctx) => {
    const today = todayIn(x.p.timezone), month = today.slice(0, 8) + '01';
    return {
      collectedToday: await n(x, `select coalesce(sum(amount_minor),0)::float8 as n from payments where tenant_id = $1 and status = 'settled' and (updated_at at time zone $3)::date = $2`, [today, x.p.timezone]),
      collectedMonth: await n(x, `select coalesce(sum(amount_minor),0)::float8 as n from payments where tenant_id = $1 and status = 'settled' and (updated_at at time zone $3)::date >= $2`, [month, x.p.timezone]),
      overdueCount: await n(x, `select count(*)::int as n from invoices i where i.tenant_id = $1 and i.due_date < $2 and not exists (select 1 from invoice_voids v where v.invoice_id = i.id)
          and i.amount_minor > coalesce((select sum(p.amount_minor) from payments p where p.invoice_id = i.id and p.status = 'settled'),0)`, [today]),
      overdueMinor: await n(x, `select coalesce(sum(i.amount_minor - coalesce((select sum(p.amount_minor) from payments p where p.invoice_id = i.id and p.status = 'settled'),0)),0)::float8 as n from invoices i
          where i.tenant_id = $1 and i.due_date < $2 and not exists (select 1 from invoice_voids v where v.invoice_id = i.id)`, [today]),
      toReconcile: await n(x, `select count(*)::int as n from payments where tenant_id = $1 and status = 'needs_reconciliation'`),
      refundsWaiting: await n(x, `select count(*)::int as n from refund_requests r left join refund_decisions d on d.request_id = r.id where r.tenant_id = $1 and d.request_id is null`),
      concessionsWaiting: await n(x, `select count(*)::int as n from fee_concessions where tenant_id = $1 and approved_at is null`),
      currency: x.p.currency,
    };
  };

  k.secure('get', '/dashboard/summary', ['owner', 'registrar', 'finance'], 'Decisions waiting, money, admissions and setup gaps for staff dashboards', async (x) => {
    const roles = x.p.roles, today = todayIn(x.p.timezone);
    const isFin = roles.includes('owner') || roles.includes('finance'), isStaff = roles.includes('owner') || roles.includes('registrar');
    const out: Record<string, unknown> = { today };
    if (isFin) out.money = await money(x);
    if (isStaff) {
      out.approvals = {
        marksToApprove: await n(x, `select count(*)::int as n from assessments where tenant_id = $1 and state = 'submitted'`),
        marksToRelease: await n(x, `select count(*)::int as n from assessments where tenant_id = $1 and state = 'approved'`),
        admissionsToReview: await n(x, `select count(*)::int as n from applications where tenant_id = $1 and state in ('applied','review')`),
      };
      const adm = (await x.q.query(`select state, count(*)::int as c from applications where tenant_id = $1 group by state`, [x.p.tenantId])).rows;
      out.admissions = { byState: Object.fromEntries(adm.map((r) => [r.state, r.c])), seats: await n(x, `select coalesce(sum(capacity),0)::int as n from admission_programs where tenant_id = $1`), held: await n(x, `select count(*)::int as n from applications where tenant_id = $1 and state in ('offered','accepted','enrolled')`) };
      const year = (await x.q.query(`select name, starts_on::text as "startsOn", ends_on::text as "endsOn" from academic_years where tenant_id = $1 and status = 'active' limit 1`, [x.p.tenantId])).rows[0] ?? null;
      const term = year ? (await x.q.query(`select t.name, t.ends_on::text as "endsOn" from terms t join academic_years y on y.id = t.year_id where y.tenant_id = $1 and y.status = 'active' and t.starts_on <= $2 and t.ends_on >= $2 limit 1`, [x.p.tenantId, today])).rows[0] ?? null : null;
      out.year = { year, term };
      out.alerts = {
        failedMessages: await n(x, `select count(*)::int as n from notifications where tenant_id = $1 and status = 'dead'`),
        pendingMessages: await n(x, `select count(*)::int as n from notifications where tenant_id = $1 and status = 'pending'`),
        emailConfigured: mailer.configured,
      };
      const setup: { key: string; label: string; to: string }[] = [];
      if (!year) setup.push({ key: 'year', label: 'Create and activate an academic year', to: '/years' });
      if (!(await n(x, `select count(*)::int as n from periods where tenant_id = $1`))) setup.push({ key: 'periods', label: 'Define school periods for the timetable', to: '/timetable' });
      if (!mailer.configured) setup.push({ key: 'email', label: 'Set SMTP_URL so notices and password resets can be sent', to: '/security' });
      out.setup = setup;
    }
    return out;
  });

  k.secure('get', '/dashboard/teacher', ['teacher'], 'My day: lessons, unmarked classes and marks to enter', async (x) => {
    const today = todayIn(x.p.timezone), wd = ((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7) + 1;
    const lessons = (await x.q.query(
      `select s.id, c.name as class, c.id as "classId", sj.name as subject, r.name as room, to_char(pe.starts_at,'HH24:MI') as "startsAt", to_char(pe.ends_at,'HH24:MI') as "endsAt", pe.name as period,
              z.substitute_id, (z.id is not null) as changed
         from timetable_slots s join classes c on c.id = s.class_id join periods pe on pe.id = s.period_id left join subjects sj on sj.id = s.subject_id left join rooms r on r.id = s.room_id
         left join substitutions z on z.slot_id = s.id and z.day = $3
        where s.tenant_id = $1 and s.weekday = $2 and s.starts_on <= $3 and (s.ended_on is null or s.ended_on >= $3)
          and ((z.id is null and s.teacher_id = $4) or z.substitute_id = $4)
          and not exists (select 1 from holidays h where h.year_id = c.year_id and h.day = $3) order by pe.ordinal`, [x.p.tenantId, wd, today, x.p.userId])).rows;
    const classes = (await x.q.query(
      `select c.id, c.name, (select count(*)::int from enrollments e where e.class_id = c.id) as learners,
              (select count(distinct a.learner_id)::int from attendance_events a where a.class_id = c.id and a.day = $3) as marked
         from classes c join class_teachers ct on ct.class_id = c.id and ct.user_id = $2 where c.tenant_id = $1 order by c.name`, [x.p.tenantId, x.p.userId, today])).rows;
    const marks = (await x.q.query(
      `select a.id, a.name, c.name as class, (select count(distinct learner_id)::int from mark_entries m where m.assessment_id = a.id) as entered,
              (select count(*)::int from enrollments e where e.class_id = a.class_id) as learners
         from assessments a join classes c on c.id = a.class_id join class_teachers ct on ct.class_id = a.class_id and ct.user_id = $2 where a.tenant_id = $1 and a.state = 'draft' order by a.created_at desc limit 8`, [x.p.tenantId, x.p.userId])).rows;
    return { today, lessons, unmarked: classes.filter((c) => c.learners > 0 && c.marked < c.learners), classes, marksToEnter: marks };
  });
}
