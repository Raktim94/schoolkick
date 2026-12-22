import type { Role } from './api';

/*
 * Navigation by job, not by module. Each role gets at most seven top-level entries. Everything else lives behind one searchable
 * Modules page, and the owner's "Teaching", "Money", "Communicate" and "Admin" entries open a short hub of the modules for that job.
 * Every old URL still opens its screen; this file only decides what the menu shows and how modules are grouped.
 */
export type Hub = 'teaching' | 'money' | 'communicate' | 'admin';
export type Item = { to: string; label: string; icon: string; match?: string[] };
export type Mod = { to: string; label: string; sub: string; hub: Hub; roles: Role[] };

const O: Role = 'owner', R: Role = 'registrar', T: Role = 'teacher', F: Role = 'finance', G: Role = 'guardian';

export const HUBS: Record<Hub, { to: string; title: string; sub: string; icon: string }> = {
  teaching: { to: '/teaching', title: 'Teaching', sub: 'Classes, timetable, marks, exams and report cards.', icon: 'marks' },
  money: { to: '/money', title: 'Money', sub: 'Fees, fee plans, payments, refunds and payroll.', icon: 'fees' },
  communicate: { to: '/communicate', title: 'Communicate', sub: 'Notices, events and conversations with families.', icon: 'notices' },
  admin: { to: '/admin', title: 'Admin', sub: 'People, reports, safety, imports and everything else.', icon: 'audit' },
};

// One line for each module: the same sentence the module shows under its own title, so it is already translated.
export const MODULES: Mod[] = [
  { to: '/classes', label: 'Classes', sub: 'Create classes, assign teachers and enrol learners.', hub: 'teaching', roles: [O, R] },
  { to: '/timetable', label: 'Timetable', sub: 'The week at a glance. Clashes for a class, teacher or room are refused.', hub: 'teaching', roles: [O, R, T] },
  { to: '/marks', label: 'Marks', sub: 'Enter marks on any device, submit for approval, then release to families.', hub: 'teaching', roles: [O, R, T] },
  { to: '/homework', label: 'Homework', sub: 'Set homework, track who handed it in, and keep syllabus coverage honest. Families are told with generic wording only.', hub: 'teaching', roles: [O, R, T, G] },
  { to: '/exams', label: 'Exams', sub: 'Open registration, set the fee and rule, then review paid registrations.', hub: 'teaching', roles: [O, R, G] },
  { to: '/exam-schedule', label: 'Exam schedule', sub: 'Clashes are refused: one class, room, learner or invigilator cannot be in two places at the same time.', hub: 'teaching', roles: [O, R] },
  { to: '/report-cards', label: 'Report cards', sub: 'Built only from marks already released. A new version withdraws the old one, with a reason.', hub: 'teaching', roles: [O, R, G] },
  { to: '/years', label: 'Years', sub: 'Years, terms and holidays. Archived years are read-only; roll classes forward when a year ends.', hub: 'teaching', roles: [O, R] },
  { to: '/college', label: 'College', sub: 'Programmes, courses, sections and grades. Registration checks seats, prerequisites and the credit limit.', hub: 'teaching', roles: [O, R, T] },
  { to: '/transcripts', label: 'Transcripts', sub: 'Grades by term, GPA, backlogs and progress to the degree. Every view is recorded in the audit log.', hub: 'teaching', roles: [O, R] },
  { to: '/faculty', label: 'Faculty', sub: 'Supervision, department calendar and minutes. Workload warnings appear when you allocate sections.', hub: 'teaching', roles: [O, R] },
  { to: '/placements', label: 'Placements', sub: 'Drives, consent-based sharing, alumni and external scholarships.', hub: 'teaching', roles: [O, R] },

  { to: '/fees', label: 'Fees', sub: 'Invoices, payments and receipts for this institution.', hub: 'money', roles: [O, R, F, G] },
  { to: '/fee-plans', label: 'Fee plans', sub: 'Plans, concessions and the accounting export. Nothing here edits an invoice that was already issued.', hub: 'money', roles: [O, R, F] },
  { to: '/reconciliation', label: 'Reconcile', sub: 'Online payments that are not settled. Families are told not to pay again while an item is here.', hub: 'money', roles: [O, F] },
  { to: '/refunds', label: 'Refunds', sub: 'Finance requests a refund; the owner approves it. An approved refund is recorded against the receipt, which itself never changes. Paying the money back is done outside SchoolKick.', hub: 'money', roles: [O, F] },
  { to: '/payroll', label: 'Payroll', sub: 'Prepare monthly salaries from your own rules.', hub: 'money', roles: [O, F] },

  { to: '/notices', label: 'Notices', sub: 'Families see notices addressed to their children\'s classes. Everything is sent through the outbox with generic wording.', hub: 'communicate', roles: [O, R, T, G] },
  { to: '/events', label: 'Events', sub: 'School events and who is coming.', hub: 'communicate', roles: [O, R, T, G] },
  { to: '/talk', label: 'Conversations', sub: 'Messages between families and teachers. The office can step in when asked.', hub: 'communicate', roles: [O, R, T, G] },
  { to: '/messages', label: 'Messages', sub: 'Whether families received what we sent, and what each message says.', hub: 'communicate', roles: [O, R, F] },
  { to: '/gate', label: 'Gate', sub: 'Visitors, pickup, early leave and QR check-in.', hub: 'communicate', roles: [O, R, G] },

  { to: '/setup', label: 'Set up', sub: 'Five short steps. Each one is a spreadsheet saved as CSV. You can stop any time and come back.', hub: 'admin', roles: [O, R] },
  { to: '/playbooks', label: 'Playbooks', sub: 'Standard procedures for the jobs a school repeats. A step turns done only when the data shows it is done.', hub: 'admin', roles: [O, R, F, T, G] },
  { to: '/people', label: 'People', sub: 'Staff and guardian accounts, and which guardian belongs to which learner.', hub: 'admin', roles: [O, R] },
  { to: '/staff', label: 'Staff', sub: 'Records, daily attendance and duty roster.', hub: 'admin', roles: [O, R] },
  { to: '/leave', label: 'Leave', sub: 'Request leave, see your balance, and (for HR) decide requests. Nobody decides their own.', hub: 'admin', roles: [O, R, T, F] },
  { to: '/household', label: 'Households', sub: 'Who may see this learner, and who to call. Every change is recorded with a reason; every view of contact details is audited.', hub: 'admin', roles: [O, R] },
  { to: '/reports', label: 'Reports', sub: 'Run a report, download it as CSV, or save it to run again. Downloads are recorded in the audit log.', hub: 'admin', roles: [O, R, F] },
  { to: '/imports', label: 'Import centre', sub: 'Bring in students, parents, teachers, classes and fees from a spreadsheet saved as CSV. New to this? The Set up page walks you through it.', hub: 'admin', roles: [O, R] },
  { to: '/transport', label: 'Transport', sub: 'Routes, vehicles, riders and the documents that must not lapse.', hub: 'admin', roles: [O, R] },
  { to: '/library', label: 'Library', sub: 'Catalogue, issue and return, fines and reservations.', hub: 'admin', roles: [O, R] },
  { to: '/hostel', label: 'Hostel', sub: 'Beds, outpasses, mess, visitors and complaints.', hub: 'admin', roles: [O, R] },
  { to: '/welfare', label: 'Health and conduct', sub: 'Clinic, allergies and incident records, with restricted access.', hub: 'admin', roles: [O, R] },
  { to: '/inventory', label: 'Inventory', sub: 'Stock, assets, vendors and purchase approvals.', hub: 'admin', roles: [O, R] },
  { to: '/certificates', label: 'Certificates', sub: 'Verifiable certificates, clubs, sports and achievements.', hub: 'admin', roles: [O, R] },
  { to: '/campuses', label: 'Campuses', sub: 'Campuses and departments, scoped views and transfers.', hub: 'admin', roles: [O, R] },
  { to: '/integrations', label: 'Website and API', sub: 'Connect your website or an AI assistant, see enquiries, manage keys and signed webhooks.', hub: 'admin', roles: [O, R] },
  { to: '/roles', label: 'Roles and access', sub: 'Who can do what. Every change is recorded in the audit log.', hub: 'admin', roles: [O] },
  { to: '/recycle', label: 'Recycle bin', sub: 'Things removed in the last 30 days. Put them back exactly as they were, or delete them for good.', hub: 'admin', roles: [O] },
  { to: '/audit', label: 'Audit log', sub: 'The latest 200 events. Entries cannot be edited or deleted.', hub: 'admin', roles: [O] },
  { to: '/data-safety', label: 'Data safety', sub: 'Backups, restore drills and a full export. A backup you have never restored is a guess.', hub: 'admin', roles: [O] },
  { to: '/india', label: 'India records', sub: 'UDISE code, PEN and APAAR ID for each student, with parental consent.', hub: 'admin', roles: [O, R] },
  { to: '/data-rights', label: 'Data rights', sub: 'Keep personal data only as long as you need it, record consent, and answer requests from families.', hub: 'admin', roles: [O, R] },
];

const inHub = (h: Hub) => MODULES.filter((m) => m.hub === h).map((m) => m.to);
const staffMenu: Item[] = [
  { to: '/', label: 'Today', icon: 'overview' },
  { to: '/admissions', label: 'Admissions', icon: 'admissions' },
  { to: '/learners', label: 'Students', icon: 'learners' },
  { to: HUBS.teaching.to, label: 'Teaching', icon: HUBS.teaching.icon, match: [HUBS.teaching.to, ...inHub('teaching')] },
  { to: HUBS.money.to, label: 'Money', icon: HUBS.money.icon, match: [HUBS.money.to, ...inHub('money')] },
  { to: HUBS.communicate.to, label: 'Communicate', icon: HUBS.communicate.icon, match: [HUBS.communicate.to, ...inHub('communicate')] },
  { to: HUBS.admin.to, label: 'Admin', icon: HUBS.admin.icon, match: [HUBS.admin.to, '/modules', ...inHub('admin')] },
];
const modules: Item = { to: '/modules', label: 'Modules', icon: 'more' };

/** The menu for one role: at most seven entries. The first four are the phone's tab bar; the rest sit under "More". */
export function menuFor(role: Role): Item[] {
  if (role === 'owner' || role === 'registrar') return staffMenu;
  if (role === 'finance') return [
    { to: '/', label: 'Today', icon: 'today' }, { to: '/fees', label: 'Fees', icon: 'fees' }, { to: '/reconciliation', label: 'Reconcile', icon: 'recon' }, { to: '/fee-plans', label: 'Fee plans', icon: 'fees' },
    { to: '/refunds', label: 'Refunds', icon: 'refunds' }, { to: '/playbooks', label: 'Playbooks', icon: 'leave' }, modules,
  ];
  if (role === 'learner') return [{ to: '/', label: 'Home', icon: 'today' }];
  if (role === 'guardian') return [
    { to: '/', label: 'Today', icon: 'today' }, { to: '/fees', label: 'Fees', icon: 'fees' }, { to: '/report-cards', label: 'Report cards', icon: 'marks' }, { to: '/homework', label: 'Homework', icon: 'homework' },
    { to: '/notices', label: 'Notices', icon: 'notices' }, { to: '/playbooks', label: 'Playbooks', icon: 'leave' }, modules,
  ];
  return [
    { to: '/', label: 'Today', icon: 'today' }, { to: '/timetable', label: 'Timetable', icon: 'timetable' }, { to: '/marks', label: 'Marks', icon: 'marks' }, { to: '/homework', label: 'Homework', icon: 'homework' },
    { to: '/notices', label: 'Notices', icon: 'notices' }, { to: '/playbooks', label: 'Playbooks', icon: 'leave' }, modules,
  ];
}

/** Is this menu entry the current place? A hub entry also stays lit on every module inside it. */
export const isOn = (i: Item, path: string) => (i.match ?? [i.to]).some((m) => m === '/' ? path === '/' : path === m || path.startsWith(m + '/'));

export const ROLE_LABEL: Record<Role, string> = { owner: 'Administrator', registrar: 'Registrar', teacher: 'Teacher', finance: 'Finance', guardian: 'Parent or guardian', learner: 'Learner' };
