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
};
const VIDEOS: Record<string, string> = { '/learners': '1-add-a-student', '/attendance': '2-take-attendance', '/marks': '3-enter-marks', '/fees': '4-record-a-fee', '/notices': '5-send-a-notice' };
for (const [path, file] of Object.entries(VIDEOS)) HELP[path]!.video = `/app/help/${file}.mp4`;

/** The entry for a path; detail pages fall back to their section. Undefined where there is nothing useful to say. */
export function helpFor(path: string): HelpEntry | undefined {
  if (path.startsWith('/classes/')) return HELP['/attendance'];
  return HELP[path] ?? HELP[`/${path.split('/')[1] ?? ''}`];
}
