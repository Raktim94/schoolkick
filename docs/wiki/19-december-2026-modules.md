# Modules added in December 2026 (API first)

These are built, tested and live in the API (see `/api/v1/openapi.json`). Since this page was written, screens were added for most of them (see the [operations ledger](20-school-and-college-operations.md) and the screenshots in the README); a few remain API-only. Accounts, backup and notifications also have docs 17 and 18.

| Module | What it does | Main endpoints |
|---|---|---|
| Academic years | Years, terms, holidays, one active year, rollover preview and atomic idempotent commit, archived years read-only | `/academic/years`, `/academic/rollover/preview`, `/academic/rollover/commit` |
| Marks and report cards | Grading schemes (versioned), subjects, weighted assessments, teacher entry, CSV preview, submit > approve > release, audited corrections, immutable versioned report cards | `/grading-schemes`, `/assessments`, `/report-cards` |
| Notifications | Outbox written with the change, email worker with retry and dead letter, preferences, quiet hours, fee reminders | `/notifications`, `/me/notification-preferences` |
| Fee plans | Versioned structures with instalments, preview and idempotent issue, approved concessions, accounting CSV, guardian statement | `/fees/structures`, `/fees/concessions`, `/fees/export.csv`, `/guardian/statement` |
| Timetable | Periods, rooms, conflict-free weekly lessons, substitutions, weekly views, lesson attendance | `/timetable/*` |
| Admissions | Programmes, pipeline, checklist, capacity and waitlist, conversion, retention erase | `/admissions/*` |
| Household | Guardian effective dates, restricted contacts, consent history, emergency contacts | `/learners/:id/household` |
| Sign-in | Institution chooser, password reset, TOTP, sessions | `/auth/*` |

## Deliberate limits
- Report cards compute from released assessments only; board-specific formats are not provided or certified.
- Admissions stores a document **checklist**, not files or ID numbers, until you decide the purpose and retention.
- Household rules are generic building blocks. Custody and consent rules differ by place: set yours with the school and its counsel.
- Fee plans do not integrate with a specific accounting package; the CSV is the interface.
- Lesson attendance is separate from whole-day attendance and does not change it.
- Timetables are scheduled by hand; there is no automatic optimiser.
