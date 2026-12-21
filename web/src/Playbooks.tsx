import { useState } from 'react';
import { t, useLocale } from './i18n';
import { Link } from './router';
import { Loading, Meter, PageHead, Status, useApi } from './ui';

type Step = { id: string; done: boolean | null; open: number };
type Playbook = { id: string; steps: Step[] };

/*
 * Standard operating procedures. The words live here (so they are translated); the server only says what the data proves.
 * Each step names the screen where the work is done and opens it directly. `open` is how many items are still waiting, if the step has a queue.
 */
type Def = { title: string; when: string; steps: Record<string, { label: string; hint: string; to: string; count?: string }> };
const DEFS: Record<string, Def> = {
  'year-start': { title: 'Start of the year', when: 'Once a year, before the first day of school.', steps: {
    year: { label: 'Create and activate the academic year', hint: 'Everything else hangs off the active year.', to: '/years' },
    terms: { label: 'Add the terms and holidays', hint: 'Terms drive marks and report cards.', to: '/years' },
    classes: { label: 'Have your classes', hint: 'Roll last year’s classes over, or add new ones.', to: '/classes' },
    periods: { label: 'Define the school periods', hint: 'The timetable needs period times first.', to: '/timetable' },
    timetable: { label: 'Build the timetable', hint: 'Room clashes are checked as you place lessons.', to: '/timetable' },
    structure: { label: 'Write the fee structure', hint: 'Instalments and due dates, once per class group.', to: '/fee-plans' },
    issue: { label: 'Issue the first fee invoices', hint: 'Parents see them straight away.', to: '/fee-plans' },
  } },
  admissions: { title: 'Admissions to enrolment', when: 'Whenever enquiries and applications arrive.', steps: {
    programs: { label: 'Open an admission programme', hint: 'Seats, required documents and dates.', to: '/admissions' },
    applications: { label: 'Receive applications', hint: 'From the website form or entered by the office.', to: '/admissions' },
    review: { label: 'Review every waiting application', hint: 'Applied and under-review applications are still open.', to: '/admissions', count: '{n} to review' },
    enrolled: { label: 'Enrol accepted students', hint: 'This creates the learner, class place and parent link in one step.', to: '/admissions', count: '{n} enrolled' },
  } },
  daily: { title: 'Every school day', when: 'Each morning and before closing.', steps: {
    attendance: { label: 'Every class has its attendance taken', hint: 'Teachers mark only the exceptions; the rest are present.', to: '/', count: 'Still to do: {n}' },
    corrections: { label: 'Look at corrections made this week', hint: 'Each correction keeps the original entry and the reason.', to: '/' },
    notices: { label: 'Send today’s notices', hint: 'Anything parents must know before they leave.', to: '/notices' },
  } },
  'fee-cycle': { title: 'Monthly fee cycle', when: 'Once a month, or each instalment date.', steps: {
    structure: { label: 'A fee structure exists', hint: 'Instalments and due dates.', to: '/fee-plans' },
    issue: { label: 'Invoices are issued', hint: 'Issue the new instalment to every student.', to: '/fee-plans' },
    concessions: { label: 'Decide waiting concessions', hint: 'Approve before the invoice goes out, not after.', to: '/fee-plans', count: '{n} to decide' },
    reconcile: { label: 'Reconcile payments', hint: 'Match UPI and bank receipts to invoices.', to: '/reconciliation', count: '{n} to match' },
    overdue: { label: 'Chase overdue fees', hint: 'Send reminders or turn on automatic ones.', to: '/fees', count: '{n} overdue' },
    refunds: { label: 'Decide refund requests', hint: 'An owner decides; finance prepares.', to: '/refunds', count: '{n} waiting' },
  } },
  exams: { title: 'Exams to report cards', when: 'Each term.', steps: {
    assessments: { label: 'Create the assessments', hint: 'Name, subject, maximum marks and weight.', to: '/marks' },
    entered: { label: 'Teachers finish entering marks', hint: 'Draft sheets are not yet handed in.', to: '/marks', count: '{n} still draft' },
    approve: { label: 'Approve submitted marks', hint: 'Check, then approve.', to: '/marks', count: '{n} to approve' },
    release: { label: 'Release approved results', hint: 'Parents see marks only after release.', to: '/marks', count: '{n} to release' },
    cards: { label: 'Issue the report cards', hint: 'One PDF per learner, with a parent page.', to: '/report-cards' },
  } },
  'teacher-day': { title: 'My school day', when: 'Each school day.', steps: {
    attendance: { label: 'Take attendance for each of my classes', hint: 'Mark only the exceptions; everyone else is present.', to: '/', count: 'Still to do: {n}' },
    marks: { label: 'Enter the marks that are due', hint: 'Draft sheets are not yet handed in.', to: '/marks', count: '{n} still draft' },
    replies: { label: 'Read parents’ messages', hint: 'Families expect an answer within a school day.', to: '/talk', count: '{n} unread' },
    notices: { label: 'Send a notice if families need to know something', hint: 'Notices go out with generic wording only.', to: '/notices' },
  } },
  'teacher-marks': { title: 'Marks for a test', when: 'Each test or exam.', steps: {
    create: { label: 'Create the assessment', hint: 'Name, subject, maximum marks and weight.', to: '/marks' },
    enter: { label: 'Enter every learner’s mark', hint: 'Press Enter to move to the next learner. Mark absent learners as absent.', to: '/marks', count: '{n} still draft' },
    waiting: { label: 'Wait for approval and release', hint: 'The office approves, then releases to families.', to: '/marks', count: '{n} with the office' },
  } },
  family: { title: 'My child’s school life', when: 'Whenever you open SchoolKick.', steps: {
    attendance: { label: 'Check today’s attendance', hint: 'You see it here as soon as the teacher saves it.', to: '/' },
    fees: { label: 'Pay fees that are due', hint: 'A payment shows as paid only after the bank confirms it.', to: '/fees', count: '{n} due' },
    report: { label: 'Read the latest report card', hint: 'It appears after the teachers and the office have checked the marks.', to: '/report-cards' },
    events: { label: 'Tell the school if you will come to events', hint: 'Answer yes, no or maybe. You can change it later.', to: '/events', count: '{n} to answer' },
    notices: { label: 'Read new notices', hint: 'Notices from your child’s school.', to: '/notices', count: '{n} unread' },
  } },
  'year-end': { title: 'End of the year', when: 'Last month of the academic year.', steps: {
    released: { label: 'All marks released', hint: 'Nothing may still be draft, submitted or approved.', to: '/marks', count: '{n} not released' },
    cards: { label: 'Final report cards issued', hint: 'Issue and, if needed, withdraw and reissue.', to: '/report-cards' },
    fees: { label: 'Clear or carry forward overdue fees', hint: 'Decide before the new year begins.', to: '/fees', count: '{n} overdue' },
    plan: { label: 'Plan next year', hint: 'Create the next academic year as planning.', to: '/years' },
    rollover: { label: 'Run the rollover', hint: 'Moves learners up and keeps history.', to: '/years' },
  } },
};

function Card({ pb }: { pb: Playbook }) {
  const def = DEFS[pb.id];
  const [openId, setOpenId] = useState<string | null>(null);
  if (!def) return null;
  const countable = pb.steps.filter((s) => s.done !== null);
  const done = countable.filter((s) => s.done).length;
  const next = pb.steps.find((s) => s.done === false);
  return (
    <section className="playbook" aria-labelledby={`pb-${pb.id}`}>
      <header>
        <h2 id={`pb-${pb.id}`}>{t(def.title)}</h2>
        <p className="muted">{t(def.when)}</p>
        <div className="setup-progress"><Meter value={done} max={countable.length} label={t(def.title)} /><span>{t('{done} of {total} done', { done, total: countable.length })}</span></div>
      </header>
      {next && <p className="pb-next"><span className="muted">{t('Next')}</span> <Link to={def.steps[next.id]!.to}>{t(def.steps[next.id]!.label)}</Link></p>}
      <ol className="pb-steps">
        {pb.steps.map((s, i) => {
          const d = def.steps[s.id]; if (!d) return null;
          const on = openId === `${pb.id}:${s.id}`;
          const state = s.done === null ? t('Routine check') : s.done ? t('Done') : t('To do');
          return (
            <li key={s.id} data-step={`${pb.id}:${s.id}`} className={`pb-step ${s.done === true ? 'done' : s.done === false ? 'todo' : 'info'}`}>
              <button type="button" aria-expanded={on} onClick={() => setOpenId(on ? null : `${pb.id}:${s.id}`)}>
                <span className="step-n" aria-hidden="true">{s.done ? '✓' : i + 1}</span>
                <span className="step-t"><b>{t(d.label)}</b>{s.open > 0 && d.count && <span className="muted">{t(d.count, { n: s.open })}</span>}</span>
                <span className="step-state">{state}</span>
              </button>
              {on && <div className="pb-body"><p className="muted">{t(d.hint)}</p><Link className="btn" to={d.to}>{t('Open this screen')}</Link></div>}
            </li>);
        })}
      </ol>
    </section>
  );
}

export function PlaybooksScreen() {
  useLocale();
  const { data, error } = useApi<{ playbooks: Playbook[] }>('/playbooks');
  return (
    <div>
      <PageHead title="Playbooks" sub="Standard procedures for the jobs a school repeats. A step turns done only when the data shows it is done." />
      {error && <Status kind="error">{error}</Status>}
      {!data && !error && <Loading />}
      <div className="playbooks">{data?.playbooks.map((pb) => <Card key={pb.id} pb={pb} />)}</div>
    </div>
  );
}
