# Menu, Modules, Playbooks and next steps

Verified against the source on 2026-12-21. Tests: `e2e/nav-clicks.mjs`, `e2e/journey.mjs`, `e2e/roles.mjs`, `server/test/playbooks.test.ts`, `nextstep.test.ts`, `worklist.test.ts`.

## The menu
Every role has at most seven menu entries. On a phone the first four are the tab bar and the rest sit under **More**.

| Role | Menu |
|---|---|
| Administrator, registrar | Today, Admissions, Students, Teaching, Money, Communicate, Admin |
| Teacher | Today, Timetable, Marks, Homework, Notices, Playbooks, Modules |
| Finance | Today, Fees, Reconcile, Fee plans, Refunds, Playbooks, Modules |
| Parent or guardian | Today, Fees, Report cards, Homework, Notices, Playbooks, Modules |
| Learner | Home |

**Teaching**, **Money**, **Communicate** and **Admin** open a short page listing the modules for that job, one line each. **Modules** (also reachable from the command palette, Ctrl or Cmd + K) lists everything the person may use, with a search box. Every older address, such as `/app/fees` or `/app/transport`, still opens its screen.

Everything on a Modules page is limited by role. Which screens a role may use is unchanged by the menu: the server still checks every request.

## Today for teachers, finance and parents
The home screen is a worklist, "Needs you today": one row per job, most urgent first, one tap to the screen where it is done. An empty list says "Nothing needs you today."; nothing is made up.

- **Teacher:** classes with attendance not taken yet, mark sheets still to enter, parent messages to read, draft notices not sent.
- **Finance:** online payments not settled (urgent when one needs a decision), refund requests waiting for a decision, overdue invoices with the amount.
- **Parent:** for the chosen child (a switcher appears with more than one child): fees due with Pay, a new report card, a recent receipt, the next event, unread notices.

API: `GET /api/v1/dashboard/worklist` (teacher, finance, guardian). The owner and registrar keep the overview.

## Playbooks
Standard procedures with live status from the data. A step is done only when the data shows it; a routine check is labelled "Routine check". Staff see six school procedures (start of the year, admissions, every school day, monthly fee cycle, exams to report cards, end of the year; finance sees the fee cycle). Teachers see **My school day** and **Marks for a test**; parents see **My child's school life**. A teacher's or parent's steps are computed from their own classes or children only. API: `GET /api/v1/playbooks`.

## Next-step cards
After something is completed, one card says what happened and offers the single next step with a button, for example "A class was created. Add or import its learners." The server picks the step from the same data as the playbooks, only from steps the person's role can do. The card lives on the screen where it appeared: following it, pressing **Not now**, or moving on is remembered (`next_step_dismissals`, per person and academic year), so the same state is not shown twice. API: `GET /api/v1/next-step`, `POST /api/v1/next-step/dismiss`.

Translations of all new words are drafts with no native-speaker review.
