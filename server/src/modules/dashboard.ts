import type { Ctx, Kernel } from '../kernel.ts';
import type { Mailer } from '../mail.ts';
import { OPEN } from '../fees/payments.ts';
import { collectFacts, VISIBLE_EVENT } from './playbooks.ts';
import { todayIn } from '../validate.ts';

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

  /**
   * "What needs me today" for the roles that are not the owner. Every row is one job with one place to do it, sorted most urgent first
   * (1 = do now, 2 = today, 3 = when you can). An empty list is a true answer: nothing is made up to fill the screen.
   */
  type Row = { id: string; kind: string; urgency: 1 | 2 | 3; to: string; name?: string; detail?: string; count?: number; amountMinor?: number; currency?: string; learnerId?: string; overdue?: boolean; date?: string };
  const order = (rows: Row[]) => rows.map((r, i) => ({ r, i })).sort((a, b) => a.r.urgency - b.r.urgency || a.i - b.i).map((x) => x.r);
  k.secure('get', '/dashboard/worklist', ['teacher', 'finance', 'guardian'], 'What needs me today: one row per job, most urgent first. Teacher (own classes), finance (money queues) or parent (own children)', async (x) => {
    const asked = x.qs('role'), mine = (['teacher', 'finance', 'guardian'] as const).filter((r) => (x.p.roles as string[]).includes(r));
    const role = asked && (mine as readonly string[]).includes(asked) ? asked : mine[0]!;
    const today = todayIn(x.p.timezone), rows: Row[] = [];
    if (role === 'teacher') {
      const classes = (await x.q.query(
        `select c.id, c.name, (select count(*)::int from enrollments e where e.class_id = c.id) as learners,
                (select count(distinct a.learner_id)::int from attendance_events a where a.class_id = c.id and a.day = $3) as marked
           from classes c join class_teachers ct on ct.class_id = c.id and ct.user_id = $2 where c.tenant_id = $1 order by c.name`, [x.p.tenantId, x.p.userId, today])).rows;
      for (const c of classes) if (c.learners > 0 && c.marked < c.learners) rows.push({ id: `attendance:${c.id}`, kind: 'attendance', urgency: 1, to: `/classes/${c.id}`, name: c.name, count: c.learners - c.marked });
      const marks = (await x.q.query(
        `select a.id, a.name, c.name as class, (select count(distinct learner_id)::int from mark_entries m where m.assessment_id = a.id) as entered,
                (select count(*)::int from enrollments e where e.class_id = a.class_id) as learners
           from assessments a join classes c on c.id = a.class_id join class_teachers ct on ct.class_id = a.class_id and ct.user_id = $2 where a.tenant_id = $1 and a.state = 'draft' order by a.created_at desc limit 20`, [x.p.tenantId, x.p.userId])).rows;
      for (const m of marks) if (m.learners > 0) rows.push({ id: `marks:${m.id}`, kind: 'marks', urgency: 2, to: `/marks/${m.id}`, name: m.name, detail: m.class, count: Math.max(0, m.learners - m.entered) });
      const f = await collectFacts(x);
      if ((f.teacher?.unread ?? 0) > 0) rows.push({ id: 'replies', kind: 'replies', urgency: 2, to: '/talk', count: f.teacher!.unread });
      const drafts = Number((await x.q.query(`select count(*)::int n from announcements where tenant_id = $1 and created_by = $2 and state = 'draft'`, [x.p.tenantId, x.p.userId])).rows[0].n);
      if (drafts > 0) rows.push({ id: 'notices', kind: 'notices', urgency: 3, to: '/notices', count: drafts });
    } else if (role === 'finance') {
      const q1 = async (sql: string, args: unknown[] = []) => (await x.q.query(sql, [x.p.tenantId, ...args])).rows[0];
      const open = await q1(`select count(*)::int n, count(*) filter (where status = 'needs_reconciliation')::int decide from payments where tenant_id = $1 and method in ('online','upi') and status = any($2)`, [OPEN]);
      if (open.n > 0) rows.push({ id: 'unsettled', kind: 'unsettled', urgency: open.decide > 0 ? 1 : 2, to: '/reconciliation', count: open.n, detail: String(open.decide) });
      const refunds = await q1(`select count(*)::int n from refund_requests r left join refund_decisions d on d.request_id = r.id where r.tenant_id = $1 and d.request_id is null`);
      if (refunds.n > 0) rows.push({ id: 'refunds', kind: 'refunds', urgency: 2, to: '/refunds', count: refunds.n });
      const od = await q1(`select count(*)::int n, coalesce(sum(i.amount_minor - coalesce((select sum(p.amount_minor) from payments p where p.invoice_id = i.id and p.status = 'settled'),0)),0)::float8 as due
          from invoices i where i.tenant_id = $1 and i.due_date < $2 and not exists (select 1 from invoice_voids v where v.invoice_id = i.id)
           and i.amount_minor > coalesce((select sum(p.amount_minor) from payments p where p.invoice_id = i.id and p.status = 'settled'),0)`, [today]);
      if (od.n > 0) rows.push({ id: 'overdue', kind: 'overdue', urgency: 2, to: '/fees', count: od.n, amountMinor: od.due, currency: x.p.currency });
    } else {
      const due = (await x.q.query(
        `select l.id as "learnerId", l.name, count(*)::int n, bool_or(i.due_date < $3) as overdue, sum(i.amount_minor - coalesce((select sum(p.amount_minor) from payments p where p.invoice_id = i.id and p.status = 'settled'),0))::float8 as due, min(i.currency) as currency
           from invoices i join guardianships g on g.learner_id = i.learner_id and g.user_id = $2 join learners l on l.id = i.learner_id
          where i.tenant_id = $1 and not exists (select 1 from invoice_voids v where v.invoice_id = i.id)
            and i.amount_minor > coalesce((select sum(p.amount_minor) from payments p where p.invoice_id = i.id and p.status = 'settled'),0) group by l.id, l.name order by 4 desc, l.name`, [x.p.tenantId, x.p.userId, today])).rows;
      for (const d of due) rows.push({ id: `fees:${d.learnerId}`, kind: 'fees-due', urgency: d.overdue ? 1 : 2, to: '/fees', name: d.name, learnerId: d.learnerId, count: d.n, amountMinor: d.due, currency: d.currency, overdue: d.overdue });
      const cards = (await x.q.query(
        `select rc.id, l.id as "learnerId", l.name from report_cards rc join guardianships g on g.learner_id = rc.learner_id and g.user_id = $2 join learners l on l.id = rc.learner_id
          where rc.tenant_id = $1 and rc.created_at > now() - interval '14 days' and not exists (select 1 from report_card_withdrawals w where w.report_card_id = rc.id) order by rc.created_at desc`, [x.p.tenantId, x.p.userId])).rows;
      for (const c of cards) rows.push({ id: `card:${c.id}`, kind: 'report-card', urgency: 2, to: '/report-cards', name: c.name, learnerId: c.learnerId });
      const receipts = (await x.q.query(
        `select r.id, l.id as "learnerId", l.name from receipts r join payments p on p.id = r.payment_id join invoices i on i.id = p.invoice_id join guardianships g on g.learner_id = i.learner_id and g.user_id = $2 join learners l on l.id = i.learner_id
          where r.tenant_id = $1 and r.issued_at > now() - interval '7 days' order by r.issued_at desc limit 5`, [x.p.tenantId, x.p.userId])).rows;
      for (const r of receipts) rows.push({ id: `receipt:${r.id}`, kind: 'receipt', urgency: 3, to: `/receipts/${r.id}`, name: r.name, learnerId: r.learnerId });
      const f = await collectFacts(x);
      const ev = (await x.q.query(
        `select e.id, e.title, to_char(e.starts_on,'YYYY-MM-DD') as "startsOn", (r.user_id is null) as unanswered from school_events e left join event_rsvps r on r.event_id = e.id and r.user_id = $2
          where e.tenant_id = $1 and e.ends_on >= $3 and ${VISIBLE_EVENT} order by e.starts_on limit 1`, [x.p.tenantId, x.p.userId, today])).rows[0];
      if (ev) rows.push({ id: `event:${ev.id}`, kind: 'event', urgency: 3, to: '/events', name: ev.title, date: ev.startsOn, count: ev.unanswered ? 1 : 0 });
      if ((f.family?.unreadNotices ?? 0) > 0) rows.push({ id: 'notices', kind: 'notices', urgency: 3, to: '/notices', count: f.family!.unreadNotices });
    }
    return { role, today, items: order(rows) };
  });
}
