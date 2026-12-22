# 2. What works today

Updated **2026-12-22** from `main`. Per-feature evidence: [`traceability.md`](../traceability.md).

**Verification:** CI on every push builds, typechecks, checks translations, runs the PostgreSQL-backed suite (`server/test/`) and the browser checks in `e2e/`.

**Release note:** work listed under "Unreleased" in the changelog is in `main` but not in a tagged release or published image yet.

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
| Competency progress card | Working | A school's own card in the PARAKH shape; not a certified document |
| India records (UDISE code, PEN, APAAR ID, consent) | Working | Working list only, not an official upload format; no Aadhaar numbers |
| Imports from other systems (column mapping, dry run, undo) | Working | No real Tally or ERP export tested |
| SMS / WhatsApp notices | Partial | One provider-neutral webhook; no real provider tested |
| Data export, deletion requests, profile history, recycle bin | Working | Owner export covers every table of the school, without secrets |
| Record search, Playbooks, next-step cards, in-app help | Working | |
| Admissions, staff, leave, payroll, faculty, placements, college programmes | Working | See [20](20-school-and-college-operations.md) |
| Transport, library, hostel, welfare, inventory, certificates | Working | Screens plus API |
| Interface languages | Partial | English plus ten drafts; no native review. Newer screens and help are covered; many older screen bodies, emails and PDFs are English |
| Dark theme, responsive layout | Working | Screenshots in `docs/screenshots/`, retaken 2026-12-06 |
| Automated accessibility checks | Partial | axe-core on every role's screens at 375 and 1440 px, light and dark; keyboard-only checks; no manual screen-reader pass or specialist audit |
| Live payment gateway, regulator templates, learner photos, native apps | Not built | See [catalog](15-feature-catalog.md) |

Not claimed anywhere in this project: that it is complete, certified, fully compliant, audited or secure beyond the controls listed in [security](10-security-privacy-operations.md).
