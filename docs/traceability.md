# Traceability

Status: **working** = implemented, tested, reachable in the UI or API; **partial** = some of it is; **planned** = nothing built. A menu link alone never counts. Evidence names a test in `server/test/` or a browser check in `e2e/`.

## Core (v0.1)

| Feature | Status | Owner role | Route / API | Permissions | Evidence |
|---|---|---|---|---|---|
| Institution sign-up, tenants, currency | working | owner | `POST /tenants` | public, rate-limited | api.test signup; fees.test |
| Auth, roles, default deny, CSRF | working | all | `/auth/*`, kernel | role list per route, RLS | api.test default-deny sweep |
| Multi-role person, active role switcher, campuses, custom roles | working | all | UI "Viewing as", `/campuses`, `/roles` | per role | roles_campuses.test |
| Learners, guardians, CSV import dry run | working | owner, registrar | `/learners*` | staff; finance read | api.test import |
| Guardian link without payment rights | working | owner, registrar | `POST /learners/:id/guardians {canPay}` | per link | fees.test |
| Classes, teacher assignment | working | owner, teacher | `/classes*` | assigned classes only | api.test teacher scoping |
| Student attendance, append-only corrections | working | teacher, staff | `/classes/:id/attendance` | assigned class | api.test |
| Guardian today view | working | guardian | `/guardian/learners` | linked children | api.test, e2e |
| Overview dashboard | working | owner, registrar | `/insights/overview` | staff | api.test |
| Audit log | working | owner | `/audit` | owner | api.test |

## Fees, payments, receipts, exams (v0.2)

| Feature | Status | Owner role | Route / API | Permissions | Evidence |
|---|---|---|---|---|---|
| Invoices (immutable, numbered, minor units) | working | finance, owner | `POST /fees/invoices` | finance/owner write; registrar read | fees.test |
| Invoice a whole class | working | finance, owner | `POST /fees/invoices/bulk`, UI "Invoice a whole class" | finance/owner, confirm step | fees.test |
| Void with reason, never delete | working | finance, owner | `POST /fees/invoices/:id/void` | blocked once paid | fees.test |
| **Cash at the office, receipt printed** (no gateway needed) | working | finance, owner | `POST /fees/invoices/:id/payments/manual` | finance/owner | fees.test, e2e |
| **UPI payment QR** (school UPI id, exact amount, reference; INR only) | working | guardian, finance | `POST /guardian/invoices/:id/upi`, `GET /fees/invoices/:id/upi` | linked guardian with pay right; finance/owner at counter | fees.test, e2e |
| UPI is never "paid" from a claim: payer gives UTR, office confirms against bank statement | working | guardian, finance | `POST /guardian/payments/:id/claim`, `/fees/payments/:id/resolve` | linked guardian; finance/owner | fees.test, e2e |
| Hosted online checkout, test provider | partial | guardian | `POST /guardian/invoices/:id/pay` | linked + `can_pay` | fees.test, e2e. **Test provider only** |
| Real card/bank provider adapter | planned | | | | adapters have never run against a real provider sandbox |
| Never paid from return URL; signed idempotent webhook; out-of-order safe | working | system | `POST /webhooks/payments/sandbox` | HMAC-SHA256 | fees.test |
| One open online/UPI payment per invoice (no double pay) | working | guardian | partial unique index | DB-enforced | fees.test |
| "Do not pay again yet" + reference + case note | working | guardian | `GET /guardian/fees` | linked child | fees.test, e2e |
| Reconciliation queue with UTR, evidence, case ETA | working | finance, owner | `/fees/reconciliation`, `/fees/payments/:id/resolve` | finance/owner | fees.test, e2e |
| Numbered receipt after verified payment only | working | payers, staff | `GET /receipts/:id` | staff or linked guardian | fees.test |
| **Receipt PDF with verification QR** | working | payers, staff | `GET /receipts/:id/pdf`, public `GET /verify/:id/:sig` | same as receipt; verify shows no names | fees.test. Latin and Devanagari text; other scripts not rendered |
| **Refund request and owner approval** | working | finance requests, owner decides | `/fees/payments/:id/refund`, `/fees/refunds`, `/fees/refunds/:id/decide` | finance/owner; owner decides | fees.test. Money is paid back outside the system; no provider-side refund |
| Partial payments | working | guardian, finance | `amountMinor` | outstanding cap | fees.test |
| Payment settings (UPI id) | working | owner, finance | `GET/PUT /fees/settings` | finance/owner | fees.test |
| Financial rows immutable at SQL level | working | n/a | triggers + grants | n/a | fees.test |
| **Exam registration, fee, review, hall ticket** | working | owner, registrar; guardian | `/exams*`, `/guardian/exams*` | registrar/owner manage; guardian own children | exams.test, e2e |
| Exam windows (open, late with late fee, closed) and attendance eligibility, staff override with reason | working | registrar | `POST /exams`, `POST /exams/:id/register` | registrar/owner | exams.test |
| Fee structures with instalments, concessions and scholarships | working | finance, owner | `/fees/structures*`, `/fees/concessions` | a different owner approves | feeplans.test |
| Late fees on ordinary invoices | planned | | | | late fee exists for exams only |
| Unpaid fee slips to print | working | finance, owner | `/fees/slips` | finance, registrar, owner | workflow_gaps.test, e2e/gaps.mjs |
| Accounting CSV export | working | finance, owner | `/fees/export.csv` | audited | feeplans.test |
| Ledger, cashbook, expenses | planned | | | | |

## Teaching and daily school work

| Feature | Status | Evidence |
|---|---|---|
| Marks sheet (keyboard, paste, autosave, history), approval, release, report cards | working | marks.test, marksgrid.test, marks_history.test, e2e/teacher-speed.mjs |
| Competency progress card (school's own, in the PARAKH shape; not certified) | working | workflow_gaps.test, e2e/gaps.mjs, e2e/screens-new.mjs |
| Academic years, terms, rollover | working | academic.test |
| Timetable, substitutions, lesson attendance (scheduled by hand) | working | timetable.test |
| Homework, notices (with print view) | working | homework.test, announcements.test, e2e/screens-new.mjs |
| Exam schedule, rooms, seats | working | examschedule.test |
| College programmes, courses, results, transcripts | working | college.test |

## People and office

| Feature | Status | Evidence |
|---|---|---|
| Admissions pipeline to enrolment | working | admissions.test |
| Household permissions and emergency contacts | working | household.test |
| Learner sign-in with age or parental consent | working | learnerportal.test, e2e/learner-consent.mjs |
| ID cards, QR gate scan, pickup, visitors, early leave | working | gate.test |
| Staff records, leave, duty roster, payroll | working | staff.test, payroll.test |
| Profile history and restore (learner, staff) | working | workflow_gaps.test, e2e/gaps.mjs, e2e/screens-new.mjs |
| Everyday corrections: accounts, leavers, classes, homework, notices | working | corrections.test, e2e/corrections.mjs |
| Year end: classes in a year, rollover, leavers | working | corrections.test, academic.test, e2e/corrections.mjs |
| Screens in ten languages (drafts, no native-speaker review) | partial | `npm run lint:i18n` |
| Erasure reaches free text (exams, hostel, activities) | working | datarights.test |
| Faculty, placements, scholarships | working | faculty_placements.test |
| Transport, library | working | transport_library.test |
| Hostel, health, inventory, certificates, clubs | working | campus_life.test |
| Imports with column mapping, dry run and undo | working (no real Tally or ERP export tested) | imports.test, workflow_gaps.test, e2e/setup.mjs |
| Record search, recycle bin with Undo | working | search.test, recycle.test, e2e/search.mjs, e2e/safety.mjs |
| India records: UDISE code, PEN, APAAR ID and consent | working (not an official upload format) | workflow_gaps.test, e2e/gaps.mjs |

## Messages, safety and integrations

| Feature | Status | Evidence |
|---|---|---|
| Email outbox with retries and quiet hours; web push | working (push untested on real devices) | notifications.test, push.test |
| SMS / WhatsApp through one webhook | partial (no real provider tested) | workflow_gaps.test |
| Parent-teacher conversations, events | working | events.test |
| Two-step sign-in, device sessions, rate limits, CSP | working | security.test, ratelimit.test, csp.test |
| Data rights: export, consent register, deletion requests, retention erase | working | datarights.test, privacy.test, export.test |
| Scoped API keys, public API, outbound webhooks, MCP | working | integrations.test, publicapi.test |
| Interface in English and ten other languages | partial: machine-assisted drafts, no native-speaker review; many older screen bodies, emails and PDFs are English | `npm run lint:i18n` |

## Public site

| Feature | Status | Evidence |
|---|---|---|
| `/countries` page: seven markets, honest status (none Available or Pilot) | working | e2e/run.mjs SEO checks |

## Accessibility

Automated axe-core checks for serious and critical violations run in CI across the six roles at phone and desktop widths, light and dark (e2e/roles.mjs) and on the newer screens (e2e/gaps.mjs, e2e/screens-new.mjs); keyboard-only checks cover eight screens (e2e/keyboard.mjs). **Not done:** manual screen-reader pass, real phones, independent audit (issue #82). Status: partial.

## Not built

A real payment or SMS/WhatsApp provider integration verified against its sandbox; official board or UDISE+ upload formats; private file storage (uploads, photos); a general ledger; automatic timetabling; published native or desktop applications (`mobile/` is configuration only). All **planned**.
