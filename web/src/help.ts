/* A thirty-second answer for each screen: what to do, in order. `wiki` is a page in docs/wiki. English only for now. */
/** `video` is a short silent recording in web/public/help (re-record with scripts/tutorials.mjs). */
export type HelpEntry = { steps: string[]; wiki: string; video?: string };
const REPO = 'https://github.com/Raktim94/schoolkick/blob/main/docs/wiki/';
export const wikiUrl = (e: HelpEntry) => REPO + e.wiki;
const h = (wiki: string, ...steps: string[]): HelpEntry => ({ wiki, steps });

const HELP: Record<string, HelpEntry> = {
  '/': h('21-menu-playbooks-next-steps.md', 'Start with the cards at the top: they are what needs you today.', 'Open one, finish it, and come back.', 'Press Ctrl K to find a person, invoice or page.'),
  '/admissions': h('19-december-2026-modules.md', 'Add an enquiry or application.', 'Move it forward as you decide.', 'An accepted applicant becomes a student.'),
  '/learners': h('06-learners-guardians-classes.md', 'Search for a student, or use Add learner.', 'Open a name to see everything about them.', 'For many students at once, use the Import centre.'),
  '/classes': h('06-learners-guardians-classes.md', 'Create a class.', 'Assign a teacher and add students.', 'Take attendance opens the register.'),
  '/people': h('18-accounts-and-sign-in-security.md', 'Add person creates a staff or parent account.', 'Link a parent connects them to a student.', 'Phone messages records a family’s SMS or WhatsApp number.'),
  '/marks': h('08-exams.md', 'Create an assessment.', 'Type marks: Enter moves down; A, E and M mean absent, exempt, missing.', 'Submit for approval, then release to families.'),
  '/report-cards': h('22-progress-cards-and-india.md', 'Release marks first.', 'Preview, then issue for one student or a whole class.', 'For a competency card, open a student and choose Progress card.'),
  '/fees': h('07-fees.md', 'Create an invoice for a student or a class.', 'Record cash or confirm a UPI payment.', 'Fee slips prints what is still unpaid.'),
  '/notices': h('24-messaging-and-printing.md', 'Write the notice and save it as a draft.', 'Publish to tell families.', 'Print gives a paper copy for families without phones.'),
  '/imports': h('23-moving-from-another-system.md', 'Save your spreadsheet as CSV.', 'Choose the file and press Check. Say which column is which if asked.', 'Import. Undo is possible while nothing has used the records.'),
  '/india': h('22-progress-cards-and-india.md', 'Record the school UDISE code.', 'Open a student to add PEN, parental consent, then APAAR ID.', 'Download the list and work from it in the UDISE+ portal.'),
  '/security': h('18-accounts-and-sign-in-security.md', 'Change your password or turn on two-step sign-in.', 'Choose how you are told about notices.', 'Sign out devices you no longer use.'),
  '/data-rights': h('10-security-privacy-operations.md', 'Set how long to keep each kind of data.', 'Record consent answers.', 'Log and decide deletion requests.'),
  '/recycle': h('10-security-privacy-operations.md', 'Find what was removed.', 'Restore puts it back exactly.', 'Items are deleted for good after 30 days.'),
  '/attendance': h('05-attendance.md', 'Mark all present, then change the exceptions.', 'Save. It works offline and sends later.', 'A correction keeps the original and your reason.'),
  '/timetable': h('19-december-2026-modules.md', 'Pick a class or teacher.', 'Add lessons; clashes are refused.', 'Use substitute or cancel for one day.'),
  '/exams': h('08-exams.md', 'Open registration with a fee and rule.', 'Families register and pay.', 'Review paid registrations and print hall tickets.'),
  '/homework': h('19-december-2026-modules.md', 'Choose a class, give a title and a due date, then set it.', 'Record who handed it in and how much of the syllabus is covered.'),
  '/events': h('24-messaging-and-printing.md', 'Add the title, date and who it is for.', 'Families reply whether they are coming; you see the count.'),
  '/talk': h('24-messaging-and-printing.md', 'Choose who to write to, add a subject and send.', 'The office sees a conversation only if one side asks it to step in.'),
  '/messages': h('24-messaging-and-printing.md', 'Check which messages reached families and which failed.', 'Open What each message says to read the exact wording.'),
  '/gate': h('20-school-and-college-operations.md', 'Scan an ID card or type its code, then press Check.', 'Sign visitors in and out, and record who collects a child.'),
  '/exam-schedule': h('19-december-2026-modules.md', 'Choose the class, subject, room, day and times, then schedule.', 'A clash of room, class, learner or invigilator is refused.'),
  '/years': h('19-december-2026-modules.md', 'Plan the year, then add its terms and holidays.', 'When it ends, preview the rollover before you commit it.'),
  '/college': h('19-december-2026-modules.md', 'Set up programmes and courses, then open sections.', 'Registering a student checks seats, prerequisites and credits.'),
  '/transcripts': h('19-december-2026-modules.md', 'Choose a student to see grades by term, GPA and backlogs.', 'Every view is recorded in the audit log.'),
  '/faculty': h('20-school-and-college-operations.md', 'Pick a tab: supervisions, department calendar or meeting minutes.', 'Fill in the form above the list to add a record.'),
  '/placements': h('20-school-and-college-operations.md', 'Add a company, then open a drive with its conditions.', 'A student’s details are shared only with recorded consent.'),
  '/fee-plans': h('07-fees.md', 'Save a plan with its amount and due date.', 'Concessions and plans never change an invoice already issued.'),
  '/reconciliation': h('07-fees.md', 'Each item is an online payment that is not settled yet.', 'Confirm it against your bank statement before settling it.'),
  '/refunds': h('07-fees.md', 'Request a refund from a paid invoice; the owner approves it.', 'Pay the money back yourself: SchoolKick only records it.'),
  '/payroll': h('20-school-and-college-operations.md', 'Set pay rules and salary structures once.', 'Start a monthly run, check it, then lock it.'),
  '/setup': h('21-menu-playbooks-next-steps.md', 'Work down the five steps; each can be left and resumed.', 'Each step has an example file to fill in.'),
  '/playbooks': h('21-menu-playbooks-next-steps.md', 'Each playbook lists the steps of a repeating job.', 'A step turns done by itself when the records show it.'),
  '/staff': h('20-school-and-college-operations.md', 'Choose the day, mark each person, then save attendance.', 'Use the duty roster below to assign duties.'),
  '/leave': h('20-school-and-college-operations.md', 'Add leave types once, then anyone can request leave.', 'Someone else decides each request; nobody approves their own.'),
  '/reports': h('19-december-2026-modules.md', 'Choose a report, set the filter and press Run.', 'Download it as CSV, or save the settings to run again.'),
  '/transport': h('20-school-and-college-operations.md', 'Add routes, then their stops and vehicles.', 'Put students on a route and watch the expiring documents tab.'),
  '/library': h('20-school-and-college-operations.md', 'Add a book with its first copy barcode.', 'Use Issue to lend a copy and to take it back.'),
  '/hostel': h('20-school-and-college-operations.md', 'Add blocks and rooms, then give each student a bed.', 'Other tabs handle outpasses, meals, visitors and complaints.'),
  '/welfare': h('20-school-and-college-operations.md', 'Record incidents, clinic visits and health alerts.', 'Access is limited, and every view is recorded.'),
  '/inventory': h('20-school-and-college-operations.md', 'Add items and count stock up or down.', 'Purchases wait for approval before the next step.'),
  '/certificates': h('20-school-and-college-operations.md', 'Choose a student and a kind, then issue the certificate.', 'Anyone can check a certificate by its code.'),
  '/campuses': h('20-school-and-college-operations.md', 'Add each campus and its departments.', 'Other tabs limit a person to one campus or transfer a student.'),
  '/integrations': h('09-api-and-integrations.md', 'Create a key to connect your website or an AI assistant.', 'Revoke the key to cut the connection off.'),
  '/roles': h('18-accounts-and-sign-in-security.md', 'Name a role and pick what it grants, then give it to a person.', 'It takes effect at their next sign-in.'),
  '/audit': h('10-security-privacy-operations.md', 'The newest events are at the top: who did what, and when.', 'Entries cannot be edited or deleted.'),
  '/data-safety': h('17-backup-and-recovery.md', 'Download all records, and record each backup you run.', 'A warning stays until a recent run has worked.'),
};
const VIDEOS: Record<string, string> = { '/learners': '1-add-a-student', '/attendance': '2-take-attendance', '/marks': '3-enter-marks', '/fees': '4-record-a-fee', '/notices': '5-send-a-notice', '/setup': '6-set-up', '/imports': '7-import-centre', '/homework': '8-set-homework', '/timetable': '9-timetable', '/report-cards': '10-report-cards' };
for (const [path, file] of Object.entries(VIDEOS)) HELP[path]!.video = `/app/help/${file}.mp4`;

/** The entry for a path; detail pages fall back to their section. Undefined where there is nothing useful to say. */
export function helpFor(path: string): HelpEntry | undefined {
  if (path.startsWith('/classes/')) return HELP['/attendance'];
  return HELP[path] ?? HELP[`/${path.split('/')[1] ?? ''}`];
}
