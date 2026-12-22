import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { str, todayIn } from '../validate.ts';

// One request has one database connection, which runs one statement at a time: queue the counts instead of sending them at once.
const queued = new WeakMap<object, Promise<unknown>>();
const num = (x: Ctx, sql: string, args: unknown[] = []): Promise<number> => {
  const run = (queued.get(x.q) ?? Promise.resolve()).then(() => x.q.query(sql, [x.p.tenantId, ...args]));
  queued.set(x.q, run.catch(() => {}));
  return run.then((r) => Number(r.rows[0]?.n ?? 0));
};
const has = (x: Ctx, ...roles: string[]) => roles.some((r) => (x.p.roles as string[]).includes(r));

/** An unpaid invoice: not voided and not fully covered by settled payments. */
const UNPAID = `not exists (select 1 from invoice_voids v where v.invoice_id = i.id) and i.amount_minor > coalesce((select sum(p.amount_minor) from payments p where p.invoice_id = i.id and p.status = 'settled'),0)`;
export const VISIBLE_EVENT = `(e.audience->>'kind' = 'all' or exists (select 1 from guardianships g join enrollments en on en.learner_id = g.learner_id
      where g.user_id = $2 and en.class_id::text in (select jsonb_array_elements_text(e.audience->'classIds')))
      or exists (select 1 from guardianships g where g.user_id = $2 and e.audience->>'kind' = 'learners' and g.learner_id::text in (select jsonb_array_elements_text(e.audience->'learnerIds'))))`;

/**
 * Everything the procedures and the next-step cards need to know, gathered once. Only the group for the caller's role is filled in,
 * so a teacher's figures are about their own classes and a parent's about their own children, never the whole school.
 */
export type Facts = {
  today: string; yearId: string | null;
  school?: {
    year: number; terms: number; periods: number; slots: number; classes: number; learners: number; programs: number; apps: number; appsOpen: number; appsEnrolled: number; guardianLinks: number;
    structures: number; issued: number; overdue: number; toReconcile: number; refunds: number; concessions: number; settledPayments: number; unmarked: number;
    assessments: number; submitted: number; approved: number; released: number; cards: number; planned: number; rollovers: number; draft: number;
  };
  teacher?: { classes: number; unmarked: number; assessments: number; drafts: number; awaiting: number; threads: number; unread: number };
  family?: { children: number; invoices: number; due: number; recentPaid: number; recentCards: number; events: number; unanswered: number; notices: number; unreadNotices: number };
};

export async function collectFacts(x: Ctx): Promise<Facts> {
  const today = todayIn(x.p.timezone);
  const yearId = (await x.q.query(`select id from academic_years where tenant_id = $1 and status = 'active' limit 1`, [x.p.tenantId])).rows[0]?.id ?? null;
  const out: Facts = { today, yearId };
  if (has(x, 'owner', 'registrar', 'finance')) {
    const [year, terms, periods, slots, classes, learners, programs, apps, appsOpen, appsEnrolled, guardianLinks] = await Promise.all([
      num(x, `select count(*)::int n from academic_years where tenant_id = $1 and status = 'active'`),
      num(x, `select count(*)::int n from terms t join academic_years y on y.id = t.year_id where y.tenant_id = $1 and y.status = 'active'`),
      num(x, `select count(*)::int n from periods where tenant_id = $1`),
      num(x, `select count(*)::int n from timetable_slots where tenant_id = $1`),
      num(x, `select count(*)::int n from classes where tenant_id = $1`),
      num(x, `select count(*)::int n from learners where tenant_id = $1 and not archived`),
      num(x, `select count(*)::int n from admission_programs where tenant_id = $1`),
      num(x, `select count(*)::int n from applications where tenant_id = $1`),
      num(x, `select count(*)::int n from applications where tenant_id = $1 and state in ('applied','review')`),
      num(x, `select count(*)::int n from applications where tenant_id = $1 and state = 'enrolled'`),
      num(x, `select count(*)::int n from guardianships g join learners l on l.id = g.learner_id where l.tenant_id = $1`),
    ]);
    const [structures, issued, overdue, toReconcile, refunds, concessions, settledPayments, unmarked, assessments, submitted, approved, released, cards, planned, rollovers, draft] = await Promise.all([
      num(x, `select count(*)::int n from fee_structures where tenant_id = $1`),
      num(x, `select count(*)::int n from fee_issuances where tenant_id = $1`),
      num(x, `select count(*)::int n from invoices i where i.tenant_id = $1 and i.due_date < $2 and ${UNPAID}`, [today]),
      num(x, `select count(*)::int n from payments where tenant_id = $1 and status = 'needs_reconciliation'`),
      num(x, `select count(*)::int n from refund_requests r left join refund_decisions d on d.request_id = r.id where r.tenant_id = $1 and d.request_id is null`),
      num(x, `select count(*)::int n from fee_concessions where tenant_id = $1 and approved_at is null`),
      num(x, `select count(*)::int n from payments where tenant_id = $1 and status = 'settled'`),
      num(x, `select count(*)::int n from classes c where c.tenant_id = $1 and exists (select 1 from enrollments e where e.class_id = c.id)
          and not exists (select 1 from attendance_events a where a.class_id = c.id and a.day = $2)`, [today]),
      num(x, `select count(*)::int n from assessments where tenant_id = $1`),
      num(x, `select count(*)::int n from assessments where tenant_id = $1 and state = 'submitted'`),
      num(x, `select count(*)::int n from assessments where tenant_id = $1 and state = 'approved'`),
      num(x, `select count(*)::int n from assessments where tenant_id = $1 and state = 'released'`),
      num(x, `select count(*)::int n from report_cards where tenant_id = $1`),
      num(x, `select count(*)::int n from academic_years where tenant_id = $1 and status = 'planning'`),
      num(x, `select count(*)::int n from rollovers where tenant_id = $1`),
      num(x, `select count(*)::int n from assessments where tenant_id = $1 and state = 'draft'`),
    ]);
    out.school = { year, terms, periods, slots, classes, learners, programs, apps, appsOpen, appsEnrolled, guardianLinks, structures, issued, overdue, toReconcile, refunds, concessions, settledPayments, unmarked, assessments, submitted, approved, released, cards, planned, rollovers, draft };
  }
  if (has(x, 'teacher')) {
    const mine = `join class_teachers ct on ct.class_id = a.class_id and ct.user_id = $2`;
    const [classes, unmarked, assessments, drafts, awaiting, threads, unread] = await Promise.all([
      num(x, `select count(*)::int n from classes c join class_teachers ct on ct.class_id = c.id and ct.user_id = $2 where c.tenant_id = $1`, [x.p.userId]),
      num(x, `select count(*)::int n from classes c join class_teachers ct on ct.class_id = c.id and ct.user_id = $2 where c.tenant_id = $1 and exists (select 1 from enrollments e where e.class_id = c.id)
          and not exists (select 1 from attendance_events a where a.class_id = c.id and a.day = $3)`, [x.p.userId, today]),
      num(x, `select count(*)::int n from assessments a ${mine} where a.tenant_id = $1`, [x.p.userId]),
      num(x, `select count(*)::int n from assessments a ${mine} where a.tenant_id = $1 and a.state = 'draft'`, [x.p.userId]),
      num(x, `select count(*)::int n from assessments a ${mine} where a.tenant_id = $1 and a.state in ('submitted','approved')`, [x.p.userId]),
      num(x, `select count(*)::int n from parent_threads where tenant_id = $1 and teacher_id = $2`, [x.p.userId]),
      num(x, `select count(*)::int n from parent_threads t where t.tenant_id = $1 and t.teacher_id = $2 and exists (select 1 from parent_messages m where m.thread_id = t.id and m.sender_id <> $2
          and m.id > coalesce((select last_id from parent_thread_reads r where r.thread_id = t.id and r.user_id = $2), 0))`, [x.p.userId]),
    ]);
    out.teacher = { classes, unmarked, assessments, drafts, awaiting, threads, unread };
  }
  if (has(x, 'guardian')) {
    const mine = `join guardianships g on g.learner_id = i.learner_id and g.user_id = $2`;
    const [children, invoices, due, recentPaid, recentCards, events, unanswered, notices, unreadNotices] = await Promise.all([
      num(x, `select count(*)::int n from guardianships g join learners l on l.id = g.learner_id where l.tenant_id = $1 and g.user_id = $2`, [x.p.userId]),
      num(x, `select count(*)::int n from invoices i ${mine} where i.tenant_id = $1 and not exists (select 1 from invoice_voids v where v.invoice_id = i.id)`, [x.p.userId]),
      num(x, `select count(*)::int n from invoices i ${mine} where i.tenant_id = $1 and ${UNPAID}`, [x.p.userId]),
      num(x, `select count(*)::int n from payments p join invoices i on i.id = p.invoice_id ${mine} where p.tenant_id = $1 and p.status = 'settled' and p.updated_at > now() - interval '3 days'`, [x.p.userId]),
      num(x, `select count(*)::int n from report_cards rc join guardianships g on g.learner_id = rc.learner_id and g.user_id = $2 where rc.tenant_id = $1 and rc.created_at > now() - interval '14 days'
          and not exists (select 1 from report_card_withdrawals w where w.report_card_id = rc.id)`, [x.p.userId]),
      num(x, `select count(*)::int n from school_events e where e.tenant_id = $1 and e.ends_on >= $3 and ${VISIBLE_EVENT}`, [x.p.userId, today]),
      num(x, `select count(*)::int n from school_events e where e.tenant_id = $1 and e.ends_on >= $3 and ${VISIBLE_EVENT} and not exists (select 1 from event_rsvps r where r.event_id = e.id and r.user_id = $2)`, [x.p.userId, today]),
      num(x, `select count(*)::int n from announcements a where a.tenant_id = $1 and a.state = 'published' and (a.audience->>'kind' = 'all' or exists (select 1 from guardianships g join enrollments e on e.learner_id = g.learner_id
           where g.user_id = $2 and e.class_id::text in (select jsonb_array_elements_text(a.audience->'classIds'))))`, [x.p.userId]),
      num(x, `select count(*)::int n from announcements a where a.tenant_id = $1 and a.state = 'published' and not exists (select 1 from announcement_reads r where r.announcement_id = a.id and r.user_id = $2)
           and (a.audience->>'kind' = 'all' or exists (select 1 from guardianships g join enrollments e on e.learner_id = g.learner_id
           where g.user_id = $2 and e.class_id::text in (select jsonb_array_elements_text(a.audience->'classIds'))))`, [x.p.userId]),
    ]);
    out.family = { children, invoices, due, recentPaid, recentCards, events, unanswered, notices, unreadNotices };
  }
  return out;
}

type Step = { id: string; done: boolean | null; open: number };
type Playbook = { id: string; roles: string[]; steps: Step[] };
const step = (id: string, done: boolean | null, open = 0): Step => ({ id, done, open });

/**
 * Playbooks are the school's standard operating procedures: the recurring jobs, in the order they must be done.
 * The server only reports facts about the data (is it done, how many are open); the words live in the web app so they are translated.
 * A step is `done` when the data proves it, never because someone ticked a box; `null` means a routine check the data cannot prove.
 */
export function playbooksFor(f: Facts): Playbook[] {
  const out: Playbook[] = [];
  const s = f.school;
  if (s) out.push(
    { id: 'year-start', roles: ['owner', 'registrar'], steps: [
      step('year', s.year > 0), step('terms', s.terms > 0), step('classes', s.classes > 0), step('periods', s.periods > 0), step('timetable', s.slots > 0),
      step('structure', s.structures > 0), step('issue', s.issued > 0),
    ] },
    { id: 'admissions', roles: ['owner', 'registrar'], steps: [
      step('programs', s.programs > 0), step('applications', s.apps > 0), step('review', s.apps > 0 && s.appsOpen === 0, s.appsOpen), step('enrolled', s.appsEnrolled > 0, s.appsEnrolled),
    ] },
    { id: 'daily', roles: ['owner', 'registrar'], steps: [
      step('attendance', s.classes > 0 && s.unmarked === 0, s.unmarked), step('corrections', null), step('notices', null),
    ] },
    { id: 'fee-cycle', roles: ['owner', 'registrar', 'finance'], steps: [
      step('structure', s.structures > 0), step('issue', s.issued > 0), step('concessions', s.issued > 0 && s.concessions === 0, s.concessions), step('reconcile', s.issued > 0 && s.toReconcile === 0, s.toReconcile),
      step('overdue', s.issued > 0 && s.overdue === 0, s.overdue), step('refunds', s.issued > 0 && s.refunds === 0, s.refunds),
    ] },
    { id: 'exams', roles: ['owner', 'registrar'], steps: [
      step('assessments', s.assessments > 0), step('entered', s.assessments > 0 && s.draft === 0, s.draft), step('approve', s.assessments > 0 && s.submitted === 0, s.submitted),
      step('release', s.assessments > 0 && s.approved === 0, s.approved), step('cards', s.cards > 0 && s.released > 0),
    ] },
    { id: 'year-end', roles: ['owner', 'registrar'], steps: [
      step('released', s.assessments > 0 && s.draft + s.submitted + s.approved === 0, s.draft + s.submitted + s.approved), step('cards', s.cards > 0), step('fees', s.issued > 0 && s.overdue === 0, s.overdue),
      step('plan', s.planned > 0), step('rollover', s.rollovers > 0),
    ] },
  );
  const t = f.teacher;
  if (t) out.push(
    { id: 'teacher-day', roles: ['teacher'], steps: [
      step('attendance', t.classes > 0 && t.unmarked === 0, t.unmarked),
      step('marks', t.assessments > 0 && t.drafts === 0, t.drafts),
      step('replies', t.threads > 0 ? t.unread === 0 : null, t.unread),
      step('notices', null),
    ] },
    { id: 'teacher-marks', roles: ['teacher'], steps: [
      step('create', t.assessments > 0), step('enter', t.assessments > 0 && t.drafts === 0, t.drafts), step('waiting', t.assessments > 0 && t.drafts === 0 && t.awaiting === 0, t.awaiting),
    ] },
  );
  const g = f.family;
  if (g) out.push({ id: 'family', roles: ['guardian'], steps: [
    step('attendance', null),
    step('fees', g.invoices > 0 && g.due === 0, g.due),
    step('report', null),
    step('events', g.events > 0 ? g.unanswered === 0 : null, g.unanswered),
    step('notices', g.notices > 0 ? g.unreadNotices === 0 : null, g.unreadNotices),
  ] });
  return out;
}

/**
 * Next-step cards. After something is completed, the data itself says what usually comes next. Each rule names the people who can do
 * that next thing (so nobody is told to do what they cannot), the screen to open, and the state that makes it true. The words live in the
 * web app. Rules are listed most-downstream first: when several are true, the one furthest along the school's year is offered.
 */
type Rule = { id: string; roles: string[]; to: string; when: (f: Facts) => boolean };
const STAFF = ['owner', 'registrar'], MONEY = ['owner', 'finance'];
export const NEXT_RULES: Rule[] = [
  { id: 'marks-approved', roles: STAFF, to: '/marks', when: (f) => (f.school?.approved ?? 0) > 0 },
  { id: 'marks-submitted', roles: STAFF, to: '/marks', when: (f) => (f.school?.submitted ?? 0) > 0 },
  { id: 'results-need-cards', roles: STAFF, to: '/report-cards', when: (f) => (f.school?.released ?? 0) > 0 && f.school?.cards === 0 },
  { id: 'applications-waiting', roles: STAFF, to: '/admissions', when: (f) => (f.school?.appsOpen ?? 0) > 0 },
  { id: 'payments-to-match', roles: MONEY, to: '/reconciliation', when: (f) => (f.school?.toReconcile ?? 0) > 0 },
  { id: 'invoices-need-payments', roles: MONEY, to: '/fees', when: (f) => (f.school?.issued ?? 0) > 0 && f.school?.settledPayments === 0 },
  { id: 'plan-needs-issue', roles: MONEY, to: '/fee-plans', when: (f) => (f.school?.structures ?? 0) > 0 && f.school?.issued === 0 },
  { id: 'learners-need-parents', roles: STAFF, to: '/setup', when: (f) => (f.school?.learners ?? 0) > 0 && f.school?.guardianLinks === 0 },
  { id: 'learners-need-fee-plan', roles: MONEY, to: '/fee-plans', when: (f) => (f.school?.learners ?? 0) > 0 && f.school?.structures === 0 },
  { id: 'class-needs-learners', roles: STAFF, to: '/learners', when: (f) => (f.school?.classes ?? 0) > 0 && f.school?.learners === 0 },
  { id: 'attendance-done-marks-waiting', roles: ['teacher'], to: '/marks', when: (f) => !!f.teacher && f.teacher.classes > 0 && f.teacher.unmarked === 0 && f.teacher.drafts > 0 },
  { id: 'parents-waiting-reply', roles: ['teacher'], to: '/talk', when: (f) => (f.teacher?.unread ?? 0) > 0 },
  { id: 'payment-received', roles: ['guardian'], to: '/fees', when: (f) => (f.family?.recentPaid ?? 0) > 0 },
  { id: 'report-card-ready', roles: ['guardian'], to: '/report-cards', when: (f) => (f.family?.recentCards ?? 0) > 0 },
];

export function playbooksModule(k: Kernel) {
  k.secure('get', '/playbooks', ['owner', 'registrar', 'finance', 'teacher', 'guardian'], 'Standard operating procedures with live status: start of year, admissions, daily attendance, fee cycle, exams to report cards, year end; for teachers and families, their own day', async (x) => {
    const f = await collectFacts(x);
    return {
      today: f.today,
      playbooks: playbooksFor(f).filter((p) => p.roles.some((r) => (x.p.roles as string[]).includes(r))).map((p) => ({ id: p.id, steps: p.steps })),
      facts: f.school ? { learners: f.school.learners, classes: f.school.classes } : undefined,
    };
  });

  k.secure('get', '/next-step', ['owner', 'registrar', 'finance', 'teacher', 'guardian'], 'The one suggested next step for me, or null. Driven by the same data as the playbooks; never offers what my role cannot do or what I already dismissed', async (x) => {
    const f = await collectFacts(x);
    const done = new Set((await x.q.query('select step_key from next_step_dismissals where tenant_id = $1 and user_id = $2', [x.p.tenantId, x.p.userId])).rows.map((r) => r.step_key));
    const epoch = f.yearId ?? 'none';
    for (const r of NEXT_RULES) {
      if (!r.roles.some((role) => (x.p.roles as string[]).includes(role))) continue;
      const key = `${r.id}:${epoch}`;
      if (done.has(key) || !r.when(f)) continue;
      return { step: { id: r.id, key, to: r.to } };
    }
    return { step: null };
  });

  k.secure('post', '/next-step/dismiss', ['owner', 'registrar', 'finance', 'teacher', 'guardian'], 'Remember that I saw or followed a suggestion, so it is not shown again for the same state', async (x) => {
    const key = str((await x.body()).key, 'key', 1, 120);
    if (!NEXT_RULES.some((r) => key.startsWith(r.id + ':'))) throw new ApiError(400, 'invalid_request', 'Unknown suggestion');
    await x.q.query('insert into next_step_dismissals (tenant_id, user_id, step_key) values ($1,$2,$3) on conflict do nothing', [x.p.tenantId, x.p.userId, key]);
    return { ok: true };
  });
}
