import type { Ctx, Kernel } from '../kernel.ts';
import { todayIn } from '../validate.ts';

const n = async (x: Ctx, sql: string, args: unknown[] = []) => Number((await x.q.query(sql, [x.p.tenantId, ...args])).rows[0]?.n ?? 0);

/**
 * Playbooks are the school's standard operating procedures: the recurring jobs, in the order they must be done.
 * The server only reports facts about the data (is it done, how many are open); the words live in the web app so they are translated.
 * A step is `done` when the data proves it, never because someone ticked a box; `null` means a routine check the data cannot prove.
 */
export function playbooksModule(k: Kernel) {
  k.secure('get', '/playbooks', ['owner', 'registrar', 'finance'], 'Standard operating procedures with live status: start of year, admissions, daily attendance, fee cycle, exams to report cards, year end', async (x) => {
    const today = todayIn(x.p.timezone);
    const [year, terms, periods, slots, classes, learners, programs, apps, appsOpen, appsEnrolled] = await Promise.all([
      n(x, `select count(*)::int n from academic_years where tenant_id = $1 and status = 'active'`),
      n(x, `select count(*)::int n from terms t join academic_years y on y.id = t.year_id where y.tenant_id = $1 and y.status = 'active'`),
      n(x, `select count(*)::int n from periods where tenant_id = $1`),
      n(x, `select count(*)::int n from timetable_slots where tenant_id = $1`),
      n(x, `select count(*)::int n from classes where tenant_id = $1`),
      n(x, `select count(*)::int n from learners where tenant_id = $1 and not archived`),
      n(x, `select count(*)::int n from admission_programs where tenant_id = $1`),
      n(x, `select count(*)::int n from applications where tenant_id = $1`),
      n(x, `select count(*)::int n from applications where tenant_id = $1 and state in ('applied','review')`),
      n(x, `select count(*)::int n from applications where tenant_id = $1 and state = 'enrolled'`),
    ]);
    const [structures, issued, overdue, toReconcile, refunds, concessions, unmarked, assessments, submitted, approved, released, cards, planned, rollovers, draft] = await Promise.all([
      n(x, `select count(*)::int n from fee_structures where tenant_id = $1`),
      n(x, `select count(*)::int n from fee_issuances where tenant_id = $1`),
      n(x, `select count(*)::int n from invoices i where i.tenant_id = $1 and i.due_date < $2 and not exists (select 1 from invoice_voids v where v.invoice_id = i.id)
          and i.amount_minor > coalesce((select sum(p.amount_minor) from payments p where p.invoice_id = i.id and p.status = 'settled'),0)`, [today]),
      n(x, `select count(*)::int n from payments where tenant_id = $1 and status = 'needs_reconciliation'`),
      n(x, `select count(*)::int n from refund_requests r left join refund_decisions d on d.request_id = r.id where r.tenant_id = $1 and d.request_id is null`),
      n(x, `select count(*)::int n from fee_concessions where tenant_id = $1 and approved_at is null`),
      n(x, `select count(*)::int n from classes c where c.tenant_id = $1 and exists (select 1 from enrollments e where e.class_id = c.id)
          and not exists (select 1 from attendance_events a where a.class_id = c.id and a.day = $2)`, [today]),
      n(x, `select count(*)::int n from assessments where tenant_id = $1`),
      n(x, `select count(*)::int n from assessments where tenant_id = $1 and state = 'submitted'`),
      n(x, `select count(*)::int n from assessments where tenant_id = $1 and state = 'approved'`),
      n(x, `select count(*)::int n from assessments where tenant_id = $1 and state = 'released'`),
      n(x, `select count(*)::int n from report_cards where tenant_id = $1`),
      n(x, `select count(*)::int n from academic_years where tenant_id = $1 and status = 'planning'`),
      n(x, `select count(*)::int n from rollovers where tenant_id = $1`),
      n(x, `select count(*)::int n from assessments where tenant_id = $1 and state = 'draft'`),
    ]);
    const step = (id: string, done: boolean | null, open = 0) => ({ id, done, open });
    return {
      today,
      playbooks: [
        { id: 'year-start', roles: ['owner', 'registrar'], steps: [
          step('year', year > 0), step('terms', terms > 0), step('classes', classes > 0), step('periods', periods > 0), step('timetable', slots > 0),
          step('structure', structures > 0), step('issue', issued > 0),
        ] },
        { id: 'admissions', roles: ['owner', 'registrar'], steps: [
          step('programs', programs > 0), step('applications', apps > 0), step('review', apps > 0 && appsOpen === 0, appsOpen), step('enrolled', appsEnrolled > 0, appsEnrolled),
        ] },
        { id: 'daily', roles: ['owner', 'registrar'], steps: [
          step('attendance', classes > 0 && unmarked === 0, unmarked), step('corrections', null), step('notices', null),
        ] },
        { id: 'fee-cycle', roles: ['owner', 'registrar', 'finance'], steps: [
          step('structure', structures > 0), step('issue', issued > 0), step('concessions', issued > 0 && concessions === 0, concessions), step('reconcile', issued > 0 && toReconcile === 0, toReconcile),
          step('overdue', issued > 0 && overdue === 0, overdue), step('refunds', issued > 0 && refunds === 0, refunds),
        ] },
        { id: 'exams', roles: ['owner', 'registrar'], steps: [
          step('assessments', assessments > 0), step('entered', assessments > 0 && draft === 0, draft), step('approve', assessments > 0 && submitted === 0, submitted),
          step('release', assessments > 0 && approved === 0, approved), step('cards', cards > 0 && released > 0, cards),
        ] },
        { id: 'year-end', roles: ['owner', 'registrar'], steps: [
          step('released', assessments > 0 && draft + submitted + approved === 0, draft + submitted + approved), step('cards', cards > 0), step('fees', issued > 0 && overdue === 0, overdue),
          step('plan', planned > 0), step('rollover', rollovers > 0),
        ] },
      ].filter((p) => p.roles.some((r) => x.p.roles.includes(r as never))),
      facts: { learners, classes },
    };
  });
}
