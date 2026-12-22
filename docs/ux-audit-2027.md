# UI/UX and feature audit (started 2026-12-22)

Method: signed in as all six roles on a synthetic school (526 learners, long and non-Latin names), screenshotted every screen at 375 and 1440 px in light English, plus Arabic (768 px, dark) and Hindi (375 px, dark), and compared each real job with the API routes. Real devices and screen readers were not used.

Severity: **C** someone keeps access or a weekly job is impossible; **H** a mistake cannot be undone, or a screen is broken or unreadable; **M** slows or confuses; **L** polish.

Status: `open`, `fixed` (with test), `issue` (too large, tracked).

| # | Sev | Role | Screen | Steps and finding | Status | Test |
|---|---|---|---|---|---|---|
| 1 | C | owner | People | A staff member leaves. No way, on screen or API, to disable their account; they can still sign in. | fixed | `server/test/corrections.test.ts`, `e2e/corrections.mjs` |
| 2 | C | owner | People | A teacher or parent cannot be helped with a forgotten password when email is off: no temporary password. Name, email and role typos cannot be corrected. | fixed | `server/test/corrections.test.ts` (screen opened by `e2e/corrections.mjs` for #1) |
| 3 | C | owner, registrar | Learner | A child leaves the school. No way to record it: they stay on registers, fee runs and counts for ever. No way to re-admit. | fixed | `server/test/corrections.test.ts`, `e2e/corrections.mjs` |
| 4 | H | owner, registrar | Learner | Name or student ID mistyped at admission: cannot be changed. | fixed | `server/test/corrections.test.ts` |
| 5 | H | owner, registrar | Classes | Class cannot be renamed or removed; a wrongly assigned teacher or wrongly enrolled child cannot be removed. | fixed | `server/test/corrections.test.ts`, `e2e/corrections.mjs` |
| 6 | H | all, phone | Any learner or class picker | At 375 px a long name makes the dropdown wider than the screen (Households, Homework, Transcripts, Report cards, Fee plans, Hostel). | fixed | `e2e/corrections.mjs` |
| 7 | H | all | Attendance, marks, staff, import | A disabled button is white text on pale grey: unreadable ("No changes to save"). | fixed | `e2e/corrections.mjs` |
| 8 | H | owner, finance | Fees | Amounts and dates break mid-number ("₹5,000.0 / 0"); on a phone amount and status are off screen. | fixed | `e2e/corrections.mjs` |
| 9 | H | owner, finance | Fees | No search in invoices; with 500+ students one child's invoice cannot be found. | fixed | `e2e/corrections.mjs` |
| 10 | H | finance | Fee slips | Always shows "Some of this page could not be loaded": the class list is refused to finance (403). | fixed | `e2e/corrections.mjs` |
| 11 | H | any | Any save while offline | The message says changes are kept on this device. That is true only for attendance and marks. | fixed | `e2e/corrections.mjs` |
| 12 | H | staff, teacher | Homework, Notices, Events | Homework and draft notices cannot be edited or deleted; an event cannot be edited, only removed. | fixed | `server/test/corrections.test.ts`, `e2e/corrections.mjs` |
| 13 | M | owner, finance | Messages | Internal codes shown as the message type (`homework_assigned`, `new_event`) and broken mid-word on phones. | fixed | `e2e/corrections.mjs` |
| 14 | M | all | Security | Signed-in devices are raw user-agent strings. | fixed | `e2e/corrections.mjs` |
| 15 | M | owner, registrar | Website and AI | Cards appear above the page heading. | fixed | `e2e/corrections.mjs` |
| 16 | M | owner, registrar | Academic years | Archiving uses the browser's box, not the app dialog. | fixed | `e2e/corrections.mjs` |
| 17 | M | all | Every screen with help | The Help button sits on its own row and pushes the title down, so titles jump between screens. | fixed | `e2e/corrections.mjs` |
| 18 | M | owner, registrar | Learners | The list silently stops at 1000. | fixed | none: the limit was raised to 5000, the list is still not paged |
| 19 | M | learner | Modules | Shows "No module matches that" although nothing was searched. | fixed | `e2e/corrections.mjs` |
| 20 | M | all | Money and receipts | Payment method shown as the stored code (`cash`, `bank_transfer`). | fixed | `e2e/corrections.mjs` |
| 21 | M | finance | Refunds | Undoing a wrongly typed payment is only worded as "refund" and "pay the money back". | fixed | `e2e/corrections.mjs` |
| 22 | M | owner, registrar | Admissions | A typo in an application (child or guardian name, email) cannot be corrected. | fixed | `server/test/corrections.test.ts` |
| 23 | M | owner, registrar | Years | A mistyped term or holiday cannot be removed. | fixed | `server/test/corrections.test.ts` |
| 24 | M | owner, registrar, teacher | Marks | An assessment created by mistake cannot be renamed or removed. | fixed | `server/test/corrections.test.ts` |
| 25 | C | owner | Academic years | No screen puts a class into a year, so the year-end rollover cannot be done at all. | fixed | `server/test/corrections.test.ts`, `e2e/corrections.mjs` |
| 26 | H | owner | Rollover | "Graduating (leaves)" left the learner on the books as a current pupil. | fixed | `server/test/academic.test.ts` |
| 27 | H | all staff | Classes, attendance | After a rollover the old year's classes stay listed beside the new ones with the same names. | fixed | `server/test/corrections.test.ts` |
| 28 | M | owner | Report cards | The learner picker cannot be searched; "issue for the class" would skip graduates. | fixed | `e2e/exam-job.mjs` (class issue); graduate case not tested |
| 29 | M | owner | Today | The setup banner arrived late and pushed the dashboard down (layout shift 0.15). | fixed | `e2e/corrections.mjs` |
| 30 | H | all | Learner, Fees, Staff, People and other older screens | About 900 pieces of text stayed in English whatever language was chosen, and the check did not notice. | fixed (drafts, no native-speaker review) | `npm run lint:i18n` now fails on any new hard-coded text |
| 31 | M | owner, registrar | Module screens (transport, library, stock, payroll…) | Long tables could not be sorted; "Yes"/"No", hints and fixed choices were always English. | fixed; hints and fixed choices without a dictionary entry still show English | `e2e/corrections.mjs` |
| 32 | H | owner | Deletion requests | Erasure left exam accommodations (can describe a disability), eligibility override reasons, outpass reasons and achievement titles. | fixed (migration 057) | `server/test/datarights.test.ts` (outpass, achievement); exam fields not asserted |

## Not covered yet

Real phones, a screen reader, two people editing the same record at once, and typed text in quick-add forms being lost on navigation have not been checked. The new edit controls for notices, events, assessments, applications, terms and holidays are tested through the API, not all through the screen. The older screens are still largely untranslated (Phase 2).

## Lighthouse 12, mobile preset, 2026-12-22

| Page | Performance | Accessibility | Best practices | SEO |
|---|---|---|---|---|
| Website, live (schoolkick.nodedr.com) | 95 | 100 | 96 | 100 |
| Website, this build on a plain local server (no compression, no HTTP/2) | 77 | 100 | 96 | 100 |
| Sign-in, local | 96 | 100 | 100 | 66 |
| Learners, signed in, local | 94 | 100 | 100 | 66 |
| Today, signed in, local, after #29 (was 88) | 94 | 100 | 100 | not run |

The app's SEO score is low because signed-in screens are not meant to be indexed. The live website is the deployed version, not this commit.
