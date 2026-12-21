# Destructive and overwriting actions: audit (issue #75)

Audited 2026-12-21 by scanning every route handler in `server/src/modules` for `DELETE`, `UPDATE` and upserts (`on conflict ... do update`), then reading each one. 74 handlers change or remove existing rows; the table groups them by what a person could lose. Decisions marked **built** are in the code with tests; the rest are explained.

The app is mostly append-only already: attendance and marks are new rows (the latest wins, nothing is replaced), invoices are voided not deleted, report cards are versioned, timetable lessons end rather than disappear. The paths that actually destroyed or overwrote something a person made were few.

## A. Things a person made and could remove or replace: now undoable (built)
Each keeps a full snapshot in the recycle bin (migration 049, row-level security, owner-only list). The response carries `recycleId`, so the screen shows an **Undo** toast (about ten seconds, naming what was removed) with no "Are you sure?". The owner's **Recycle bin** (Admin) puts things back exactly (same ids, answers, seats) or deletes for good after typing the name (recorded in the audit log). Items purge after 30 days. A restore that would clash (same name, same room and time) is refused with the reason and leaves the item in the bin. Tests: `server/test/recycle.test.ts`, `e2e/safety.mjs`.

| Path | What was lost | Before | Decision |
|---|---|---|---|
| `POST /events/:id/remove` | the event and everyone's yes/no/maybe answers | hard delete, no protection | snapshot, Undo, recycle bin |
| `POST /reports/saved/:id/delete` | a saved report definition | hard delete | snapshot, Undo, recycle bin |
| `POST /exam-sessions/:id/remove` | the exam, its seat plan and invigilators | hard delete behind a generic confirm | snapshot, Undo (confirm removed), recycle bin |
| `PUT /college/grade-scale` | the whole previous grading scale | replaced silently | previous scale snapshotted, Undo |
| `POST /campuses/transfer` | the learner's class places (classes do not travel between campuses) | rows deleted silently | places snapshotted, Undo; the response says how many were removed |

## B. Derived or housekeeping data: no person's work is lost (no change)
| Path | Why it is safe |
|---|---|
| `POST /payroll/adjustments` (regenerates payslips) | payslips are recomputed from the adjustments and salary rules, which are kept |
| Sessions, password-reset links, push subscriptions, rate limits (`auth.ts`, `notify.ts`, `roles.ts`, `campuses.ts`) | device and token state; deleting it signs someone out, nothing else. Role and campus changes end the person's sessions on purpose so new access applies at once |
| `POST /imports/:id/rollback` | this *is* the undo for an import: it removes only what the batch created, refuses when a row has since been used (a paid invoice), and voids untouched invoices instead of deleting them |

## C. Irreversible on purpose (erasure and retention): typed confirmation, preview and audit
| Path | What happens | Protection |
|---|---|---|
| `POST /data-rights/erase` (and the daily job, if the owner turns it on) | messages and visitor entries older than their retention period are erased | owner only; **Preview erase** shows counts first (dry run is the default); the **Erase now** button now needs the word `ERASE` typed and states exactly what goes (was a generic confirm); each run is recorded |
| `POST /data-rights/deletion-requests/:id/decide` | a learner's personal details are replaced by "Erased learner" | owner only, reason recorded, audit entry |
| `POST /admissions/purge` | personal details of closed applications past retention | owner only, retention date set per programme, audit entry |
| `POST /emergency-contacts/:id/remove` | the contact's phone number is erased | needs a reason, audit entry |
| `POST /welfare/health-notes/:id/remove` | a health note is hidden (`removed_at`) | named roles only, audit entry |

Hard deletes outside erasure and retention are now limited to the recycle bin's own purge (owner, name typed, audit entry) and its 30-day job.

## D. State changes that keep their history (no change; the history is the undo)
Each of these records a new row or an end date. Nothing is lost, and the reverse is a forward action.
`attendance` (append-only, a correction keeps the original and the reason), `marks` (append-only; the new **History of every entry** view lists every entry with who, when and why), invoice void (recorded, refused if payments exist), report card withdraw/reissue (versioned), timetable end/replace (old lesson kept), household withdraw and pickup revoke (end date; grant again), ID card replace, leave cancel, hostel vacate and outpass decisions, library lost, college registration drop, admissions transitions, fee concession approval, learner sign-in revoke, webhook and enquiry-form disable (switch on again).
**API key revoke and rotate** cannot be undone by design (a leaked key must stay dead); the owner creates a new key.

## E. Overwrites of the current value (settings and profiles)
| Path | What is replaced | Protection and decision |
|---|---|---|
| `PUT /fees/settings` (UPI id) | where parents' money is sent | **built:** the audit entry now keeps the previous id next to the new one (`server/test/overwrites.test.ts`) |
| `PUT /automations`, `PUT /rooms/:id/capacity`, `POST /classes/:id/year`, `POST /faculty/allocate`, transport assignments, retention rules | one setting or link | owner or named roles only, audit entry with the new value; configuration, not personal data. Left as is |
| `PUT /learners/:id/profile`, `PUT /staff/:id/profile` | date of birth, address, previous school, medical alert; staff employee number and phone | owner/registrar or HR only, audit entry (who and when). The previous values are **not** copied into the audit log on purpose: copying old personal data would put it outside the erasure process. A proper profile history that honours erasure is open (see issue) |
| Own notification preferences, event answers, push keys | the person's own choice | own data; changing it again is the undo |
| Imports (apply) | creates records, never overwrites an existing one silently | preview with row-level errors first (**Check file**), commit, **Undo this import** per batch (confirm names what is removed) |

## What was not tested
Restore across very large events (thousands of answers); a restore while another person edits the same item; the recycle bin on screen readers (the controls are labelled and keyboard operable; no manual audit).
