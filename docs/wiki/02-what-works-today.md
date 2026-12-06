# 2. What works today

Table updated **2026-12-06** from the current `main` and the browser checks in `e2e/` (the verification notes below date from 2026-11-04; the test count is now higher, see CI). Traceability: [`traceability.md`](../traceability.md).

**Verification:** `npm run typecheck` and `npm run build` pass locally. The PostgreSQL-backed suite (`server/test/*.test.ts`, 34 test cases) passes locally against PostgreSQL (2026-11-04) and **in CI** (GitHub Actions run 41798013140, 2026-11-04). CI had been failing on every earlier `main` run since 0.3.0 because the three test files ran concurrently and raced creating the cluster-wide `campusos_app` role; fixed by running test files serially (commit "Run API test files serially"). So "working" in the ledger had no green CI behind it until that fix.

**Release note:** the version in source is 0.3.0 but the only published GitHub release/tag is `v0.1.0`. A tagged 0.3.0 release is a maintainer decision.

| Area | Status | Notes |
|---|---|---|
| Institution sign-up, roles, custom roles, campuses, sessions | Working | Default-deny route registry; CSRF header/origin check |
| Password reset by email, TOTP two-step sign-in, device sessions | Working | See [18](18-accounts-and-sign-in-security.md) |
| Learners, guardians, households, class enrolment, ID cards | Working | Manual entry and CSV import with dry run; no photos on ID cards |
| Class attendance with kept corrections | Working | Append-only; reason required; offline drafts sent on reconnect |
| Family view, events, parent-teacher conversations, notices, web push | Working | Linked learners only; push needs VAPID keys and is untested on real devices |
| Learner sign-in | Working | Age 13 and over, or with recorded consent |
| Overview, scheduled reports, audit log | Working | Staff / owner |
| Fee plans, invoices, cash, UPI QR, receipts (PDF + verification), refunds, reconciliation | Working | Payment confirmed by staff against bank evidence |
| Hosted online checkout | Partial | **Test provider only**; adapters never run against a real provider sandbox |
| Exam registration, schedule, hall tickets | Working | Hall ticket shows room, seat and time |
| Marks, approval and release, report cards, mark sheet PDF | Working | No board-specific formats |
| Academic years, timetable, homework, notices | Working | Timetable is scheduled by hand |
| Admissions, staff, leave, payroll, faculty, placements, college programmes | Working | See [20](20-school-and-college-operations.md) |
| Transport, library, hostel, welfare, inventory, certificates | Working | Screens plus API |
| Interface languages | Partial | English plus ten drafts (headings, navigation, sign-in); no native review; screen bodies, emails and PDFs English |
| Dark theme, responsive layout | Working | Screenshots in `docs/screenshots/`, retaken 2026-12-06 |
| Automated accessibility checks | Partial | axe-core on every staff screen at 375 and 1280 px, keyboard-only pass, Lighthouse 100/100/100 on sign-in; no manual screen-reader pass or specialist audit |
| Live payment gateway, regulator templates, learner photos, QR check-in, native apps | Not built | See [catalog](15-feature-catalog.md) |

Not claimed anywhere in this project: that it is complete, certified, fully compliant, audited or secure beyond the controls listed in [security](10-security-privacy-operations.md).
