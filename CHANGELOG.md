# Changelog

## 0.6.1 — 2026-12-24

- Teachers, finance staff and parents: the section headings on the Modules page no longer lead to "This page does not exist".
- Phones: table cells keep words, amounts and IDs whole instead of breaking them after a few letters. A table that is still too wide scrolls inside its own box.
- Checkboxes sit beside their words instead of in a tall empty box above them.
- The learner and people search boxes no longer push the page sideways on narrow phones.
- Screen readers: action columns have a header, and the attendance register and weekly timetable use valid roles.
- Help: the remaining 31 screens now have a short "what to do" in the Help panel, in all 10 languages (translations are drafts without native-speaker review).
- Help: short action-only videos for Set up, the Import centre, Homework, Timetable and Report cards. Videos record staff screens, so parents and students now get the written steps only.
- Help: on screens with a "next step" card, the Help button now sits beside the page heading instead of above the card; on phones the heading no longer drops below it.
- Tables in the Import centre, import checks, invitations and timetable periods are react-aria tables: arrow keys move between rows and cells.
- Phones: the year rollover table fits the screen; its class dropdowns no longer push it sideways.
- The same react-aria tables are used for the audit log, messages, backup runs, consent answers, early leave, leave requests, concessions, waiting consents and mark history.
- Timetable: "No lessons" no longer breaks in the middle of a word on a narrow day card.

## 0.6.0 — 2026-12-22

- **Security fix: strangers could create schools from the public sign-in page.** `POST /api/v1/tenants` and the Create institution tab were open to anyone unless the operator remembered to set `ALLOW_SIGNUP=0`, and every installer and Compose file shipped with it on. Sign-up is now limited to **the first school on an install** (`ALLOW_SIGNUP=first`, the new default). `0` never allows it; `open` allows anyone and is meant only for a throw-away public demo. Existing installs that still say `ALLOW_SIGNUP=1` get the safe behaviour after updating (only `open` opens it). The sign-in page hides the Create institution tab when it is closed (`GET /api/v1/auth/signup`), two simultaneous first sign-ups still create one school, and `server/test/signup_mode.test.ts` covers all three modes. People join an existing school only by invitation.
- **US dollars by default.** A new institution is created in USD (any ISO currency still works). For USD schools the fee screens offer cash, check, bank transfer (ACH or wire) and other, and the UPI form and UPI option appear only for INR schools. Dashboard and worklist fall back to dollars.
- **Public demo is now a read-it-yourself school.** With `DEMO_SEED=1` an empty database is filled with one fictional US school (Maple Grove Academy, dollar fees, check and ACH payments, marks, bus routes, library, events) and `DEMO_MODE=1` shows its four sign-ins on the sign-in page. Nobody can create another school there. Retake the screenshots with `scripts/us-shots.mjs`.
- Website and README now describe US dollar invoices with check, ACH and cash payments recorded by the office; all screenshots were retaken from the demo school; the UPI screenshot and clip were removed.

### Two editors, Back button, help videos

- Saving a student profile, staff record, PEN/APAAR ID or mark on top of someone else's newer change is refused with a message, not silently overwritten.
- The unsaved-typing warning also covers the Back and Forward buttons, tabs inside a screen and buttons that move to another screen.
- The help panel plays a short video on the students, attendance, marks, fees and notices screens.
- Table hints, dropdown choices and dashboard tasks are translated (machine drafts, not reviewed by native speakers).
- Dashboard figures, the next setup step and "No parent linked" are translated; form fields no longer overlap on tablets.
- Optional direct WhatsApp sending through Meta's Cloud API (not yet tried with a real account).

### Languages, tables and everyday corrections

- Languages, tables and erasure (2026-12-22):
  - The older screens (learner, fees, staff, people, exams, gate, care and the rest) are translated into the ten other languages. Drafts, no native-speaker review. `npm run lint:i18n` now fails on hard-coded text.
  - Module tables sort by any column, by mouse or keyboard. Text and spacing sizes come from one scale.
  - A deletion request also clears exam accommodations, eligibility override reasons, outpass reasons and achievement titles (migration 057).
- Everyday corrections (2026-12-22, `docs/ux-audit-2027.md`, migration 055):
  - An administrator can correct a person's name, email and roles, set a temporary password, and switch an account off or on.
  - A learner can be recorded as left and re-admitted; name and student ID can be corrected. Unpaid fees and history are kept, and their own sign-in is switched off.
  - Classes can be renamed, emptied and deleted; teachers and learners can be taken off. Homework and draft notices can be edited and deleted (with Undo); events, application details and assessment names can be edited; a mistyped term or holiday can be removed.
  - Year end works from the screens (migration 056): classes join the year in session, the rollover can create next year's classes with their teachers, graduating learners are recorded as left, and archived years' classes drop off daily lists.
  - Five short action-only tutorial videos can be recorded with `scripts/tutorials.mjs`; the Today page no longer jumps as it loads; erasing a learner also clears the reason they left.
  - Fixed: long names no longer push phone screens sideways; disabled buttons are readable; money and dates no longer break mid-number; invoices and learner pickers can be searched; fee slips load for finance; the offline message no longer claims other forms were saved.
- Hardening and finishing (2026-12-22):
  - **Privacy:** a deletion request now also reaches the learner's sign-in, account requests, applications, report cards, certificates, pickup and early-leave records, parent messages, hostel complaints and the recycle bin (migration 054). The owner's export covers every table of the school, without passwords or secrets. Restoring a profile no longer brings back an APAAR ID whose consent was refused.
  - **Security:** another school's ids answer "not found" on every by-id read. Webhooks are refused for private addresses however they are written, and checked again when the connection is made. The public enquiry form has a size limit and uses the same trusted client address as sign-in. Every CSV export has the same spreadsheet-formula guard.
  - **Fixed:** typed marks no longer blank for a moment after autosave; compact layout now makes text smaller; Ctrl K works before search has loaded; saving a progress card someone else has changed is refused instead of overwriting it; a double click no longer submits a form twice.
  - **Faster first load:** the main script went from 557 kB (176 kB gzip) to 327 kB (104 kB gzip).
  - **Translations:** the newer screens and the help panel are translated into all ten languages (machine-assisted drafts, no native-speaker review); `npm run lint:i18n` now checks every screen file.

- Progress cards, India records, moving in, and families without email (2026-12-22, #77 #78 #79 #80 #81 #84 #85):
  - **Competency progress card** in the shape of the PARAKH Holistic Progress Card: per student and period, drafted by teachers, published by the office, printable. Not an NCERT or board certified document. Migration 052.
  - **India records**: UDISE code, PEN and APAAR ID with parental consent, a missing-data report and a CSV working list (not an official upload format). No Aadhaar numbers are stored. Migration 051. Rules and sources: `docs/wiki/22-progress-cards-and-india.md`.
  - **Import from other systems**: title rows skipped, common column names recognised, a "which column is which?" step, day-first dates, rupee amounts and closing balances. Not tested against real Tally or ERP files.
  - **SMS and WhatsApp** through a webhook (`MESSAGE_WEBHOOK_URL`), recorded with consent; **fee slips** and **notice** print views. Tested with a mock provider only. Migration 053.
  - **Profile history** for learner and staff profiles with restore; erasure removes it. Migration 050.
  - **Help** on the main screens, confirm and reason boxes in the app's own dialogs, a compact layout switch.
  - New translations are drafts with no native-speaker review.
- Workflow (2026-12-21, #70 #72 #76 and #69 for teachers and parents):
  - **Menu by job.** Owner and registrar: Today, Admissions, Students, Teaching, Money, Communicate, Admin (was about 40 destinations). Teacher, finance and parent menus have at most seven entries and end with **Modules**, a searchable page of everything the role may use with one line each. The phone tab bar is four entries plus More. Every old address still opens its screen. `e2e/nav-clicks.mjs` fails if a menu has more than seven entries or a common task takes more than two clicks.
  - **Next-step cards.** After a completed action one card says what happened and offers the single next step (14 states, role-aware). It lives on the screen where it appeared and is remembered once followed, dismissed or moved past (migration 047, `next_step_dismissals`, row-level security with a cross-school test). API: `GET /next-step`, `POST /next-step/dismiss`.
  - **Role homes are worklists.** Teacher, finance and parent homes show "Needs you today": one row per job, most urgent first, one tap to act, and an honest empty state. Parents get a child switcher. API: `GET /dashboard/worklist`.
  - **Playbooks for teachers and parents** (My school day, Marks for a test, My child's school life), computed from the person's own classes or children. All Playbooks wording is now translated (it was English only).
  - `e2e/journey.mjs`: a new person signs up and runs a school year using only Playbooks and next-step cards; it fails if a step has no link, lands on a missing or refused screen, or does not turn done when its work is done. Rollover and the routine steps are link-checked only.
  - New translations are drafts with no native-speaker review.
- Search and safety (2026-12-21, #74 #75; audit in `docs/destructive-actions-audit.md`):
  - **Record search.** The search box (Ctrl or Cmd + K, or the search button on a phone) now finds learners, staff and invoices by name, admission number, phone number (digits only, so any format matches) or invoice number, grouped, with the matching field shown. What a person can find follows their role: administrators and registrars find all three; finance finds learners and invoices; a teacher only the learners of their own classes; a parent only their own children and those children's invoices. Phone numbers can be searched by administrators and registrars only, are never echoed back, and a phone search is recorded in the audit log without the number. Wildcard characters are plain characters. Requests wait 200 ms after typing and a slower earlier answer can never replace a newer one. `GET /api/v1/search`, migration 048 (trigram indexes, with a plain-index fallback if `pg_trgm` cannot be created).
  - **Undo for removals.** Removing an event, a saved report or an exam session, replacing the grading scale, or transferring a learner between campuses (which drops their class places) now shows an Undo toast naming exactly what was removed; nothing asks "Are you sure?". The owner's **Recycle bin** (Admin) puts things back exactly (same ids, answers, seats) or deletes them for good after typing the name; items purge after 30 days. Migration 049, row-level security, cross-school tests. A restore that would clash is refused with the reason.
  - **Erasure needs a typed confirmation** (`ERASE`) and states exactly what goes; the preview stays the default.
  - The audit entry for a change of the school UPI id now keeps the previous id.
  - New translations are drafts with no native-speaker review.
- Teacher speed (2026-12-21, #73; numbers in `docs/teacher-speed.md`, measured by `e2e/teacher-speed.mjs`, now in CI):
  - **Marks sheet is a keyboard grid**: one field per learner; type a mark or A/E/M; Enter or the arrows move between learners; a column pasted from a spreadsheet fills down (or is matched by name or student ID); the first empty field has focus on opening. Typing marks for a class went from 3 taps to 1 tap (plus the keys), pasting a column is 1 tap and 1 key, and correcting a mark on a draft sheet is 1 tap.
  - **Autosave with a visible state** on draft sheets ("Saving…", "All changes saved.", "Not saved." with Retry, offline note); typed marks are kept on the device meanwhile. **"x of y entered"**, inline validation in words, and Submit stays off until everyone has an entry.
  - **History of every entry** under each sheet (new `GET /api/v1/assessments/:id/marks/history`, assigned teacher and staff only); a correction after submission still needs a reason and never replaces the original.
  - **Fixed:** on phones the marks sheet's Save button was hidden under the bottom tab bar. Sticky action bars now sit above the tab bar.
  - Attendance: the button reads "Mark all present" when nobody is marked yet. Whole-class attendance stays at 3 taps from home.
  - New translations are drafts with no native-speaker review.
- Bug sweep (2026-12-21), found by signing in as each of the six roles and visiting every menu screen at 375 and 1440 px in light and dark (`e2e/roles.mjs`, now in CI):
  - A failed load no longer looks like "nothing here". When the server fails or the network drops, the page shows one alert ("Some of this page could not be loaded. Your data is safe.") with **Try again**, and empty states say "This could not be loaded" instead of "No learners yet" or "Nothing is waiting" (`e2e/errors.mjs`, now in CI).
  - Fee plans: the registrar no longer triggers refused requests (the screen is read-only for them); finance no longer calls an owner-only class list.
  - Events: teachers no longer trigger a refused transport-routes request.
  - Finance home had two page headings; now one.
  - A parent whose child has no ID card yet gets a plain message instead of a 404 (`GET /guardian/id-card/:learnerId` returns `{ issued: false }`; with a card it also returns `issued: true`).
  - Phone: theme buttons, chips, small buttons, back links and summaries are at least 44 px to touch; text areas are 16 px so iOS does not zoom.
  - `scripts/i18n/add.mjs` adds a string to all ten dictionaries in one step; the Playbooks translations that had been added to the generated files only are back in the source files. New translations are drafts with no native-speaker review.

- Playbooks (new screen, `/playbooks`): six standard operating procedures (start of year, admissions to enrolment, every school day, monthly fee cycle, exams to report cards, end of year). Each step shows live status from the data, how many items are still waiting, and opens the screen where the work is done. A step is only marked done when the data shows it; routine checks are labelled as such. Finance sees the fee cycle only. API: `GET /api/v1/playbooks`.
- Menu: Playbooks sits second for staff and finance, and in the phone tab bar.
- Dashboard: "Needs a decision" no longer says "screen planned (#25/#27/#28/#30)"; each item now opens its screen.
- Research and issues: `docs/research/2026-12-workflow-and-gaps-research.md`; issues #69-#84 (label `workflow-ux`).

## 0.4.0 — 2026-12-08

- Automatic reminders (off by default; owner switches them on under Setup > Automatic reminders): overdue-fee reminders to linked parents once a day after 08:00 school time (moved from Fees), and a reminder to class teachers when a class has no attendance by 10:00 on a weekday. Both go through the normal notification queue, so quiet hours and retries apply.
- Setup: add one teacher with their class in one step (the CSV import is still there).
- Marks entry: one compact row per learner on phones; Enter moves to the next learner's marks.
- Fixes found in the 2026-12-08 audit: two staff recording cash at the same moment could both take the same balance (invoice-creating payments now take a lock first); staff could register a learner from another school for an exam (now refused); a provider failure or chargeback after a refund could push an invoice's paid amount negative (the payment stays settled and the event is recorded); a late online settlement could push an invoice past its total (it now goes to reconciliation); the overdue-fee reminder now subtracts refunds, as the invoice screens do.
- Accessibility sweep now also flags controls that run past their card.

## 0.5.0 — 2026-12-11

- Report cards across several subjects: every subject on one table with marks, percent and grade, the assessments behind each, and an **overall** result (average of the subjects that have a result; a subject that is all absent or exempt is left out, never counted as zero). A term can now be chosen (the screen could only do the whole year before), and a term from another year is refused. The PDF is rebuilt as a proper report card (school, class, term, subject table, overall) and is drawn from the issued record. An optional **pass mark** shows pass or did not pass per subject and overall (a learner passes when every subject with a result reaches it). New **Issue for a whole class** (`POST /report-cards/issue-class`) gives a first card to everyone with released results and leaves existing cards alone.
- Parents get a **Report cards** page with every issued card for each linked child and a printable PDF (the API existed, the screen did not); the learner's own home uses the same table.
- ID card QR can take attendance: **Gate > Scan a code** reads a learner's ID card (camera, or typed) and marks them present once for the day; an option switches it to identify-only. Staff-only, replaced cards and learners who have left are refused, every scan is logged (migration 046) and counted in the day's gate report. One scanner handles both ID cards and the family's short-lived check-in codes.
- Accessibility and end-to-end test updated for the list-first Learners page.

## Unreleased

- Easy onboarding (2026-12-07): a guided **Set up** page (classes, teachers with their classes, students with class and parents, missing parent links, invitations), each step a CSV with a plain-words preview; new `links` and `enrolments` import kinds; student and teacher files can name classes and parents and create what is missing; invitation emails for new accounts (`?invite=1`, *Invite everyone*); the sidebar folds its groups; a first-name greeting and setup banner on the home screens.
- Website API (2026-12-07): keys gain `people:read`, `people:write`, `imports:write`, `attendance:read`, `auth:login`, `sso:issue` and `admin` scopes; JSON and CSV endpoints under `/api/v1/public`; `POST /public/auth/login` checks a password for a website and returns a one-time link into the app; `POST /public/sso/link` vouches for a teacher, parent or learner; `GET /api/v1/sso/consume` opens the app signed in.
- MCP server (2026-12-07): `POST /mcp` (Streamable HTTP) with tools for people, CSV, attendance and sign-in links plus `find_api`/`call_api` over the whole API; `mcp/schoolkick-mcp.mjs` bridges local-command assistants. An `admin` key acts as the owner who made it, is audited, and cannot manage keys or sign-in security. See docs/wiki/20-website-and-ai.md.

- Documentation and screenshots refreshed (2026-12-06): README, wiki page 02 and the public website (features, roadmap, FAQ, home scope note, screenshots page, `/llms.txt`) now describe what the app does today instead of the 0.3.0 scope. New screenshots of the learner profile, marks, transport, library and events with seeded demo data (`e2e/module-shots.mjs`); the existing set was retaken from the current build. Generic record tables (transport, library and others) now use the standard table styling, and transport times show as HH:MM.

- Ten interface languages besides English (#53): Chinese, Hindi, Spanish, French, Arabic, Bengali, Portuguese, Russian, Urdu and Indonesian, chosen as the most spoken worldwide. Arabic and Urdu switch the layout to right-to-left. Each dictionary is a separate chunk loaded only when chosen, the language follows the browser's preference list on first visit, and `npm run lint:i18n` fails if any page title is missing from any of them. Drafts only: shell, navigation, page headings, sign-in and common buttons; no native-speaker review yet. Edit `scripts/i18n/<lang>.txt` and run `node scripts/i18n/build.mjs`.
- Web push (#54): optional, self-hosted with VAPID keys (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`; see deploy/.env.example). People turn it on per browser under Security > Notifications. The push text is the same generic wording as email, dead browsers are removed automatically, and someone with email off still gets the push.
- Signed-in routes no longer receive the unrestricted database pool, only the tenant-scoped transaction (two remaining writes moved over). Invoice numbering lives in its own module. See docs/wiki/19 for the modules added this month.
- Added an admissions pipeline: programmes with seat capacity, enquiry to applied to review to offered, waitlist or accepted to enrolled, a required-document checklist (tracked only, no files or ID numbers stored), duplicate-submission refusal, capacity-aware offers with waitlist promotion, one-time conversion into learner, guardian link and enrolment, an append-only history, and erasure of personal details after the retention date. API only for now (`/api/v1/admissions/*`).
- Added a manual timetable: periods, rooms and weekly lessons where a class, teacher or room can never be double-booked (enforced by the database), one-day substitutions and cancellations that notify the teachers involved, holidays applied to the weekly views for teachers, classes and linked families, history-preserving lesson changes, and optional lesson-level attendance kept apart from whole-day attendance. API only for now (`/api/v1/timetable/*`); no automatic scheduling.
- Added fee structures with instalments (versioned), preview and idempotent issue to a class, scholarship/waiver concessions that need approval by a different owner and apply only to invoices issued afterwards, an audited accounting CSV (`/api/v1/fees/export.csv`) and a guardian statement that keeps due, paid, refunded and pending apart (`/api/v1/guardian/statement`). Invoice numbering moved out of the fees route module.
- Added household permissions: guardian links now carry effective dates, purpose and who authorised them, with an append-only history; a restricted kind records a person who must not get access; access withdrawal or expiry applies to open sessions, fee/exam/results views, queued messages and exports at once (the `guardianships` view enforces it everywhere). Emergency contacts are staff-only, have a retention date and are erased on removal. API only for now (`/api/v1/learners/:id/household`). Jurisdiction-specific rules are for the school and its counsel to define.
- Sign-in now asks which institution to open when the same email and password exist in more than one (only after the password matches, so nothing is revealed otherwise); roles and sessions stay per institution. Switching = sign in again and pick the other.
- Added marks and report cards: versioned grading schemes, subjects, weighted assessments (scored/absent/exempt/missing), assigned-teacher entry with CSV validation preview, submit then approve then release with notices to linked families, audited corrections after release, and immutable versioned report cards (reissue or withdraw with a reason; families see only the current issued card). API only for now (`/api/v1/assessments`, `/report-cards`). Local board formats are not validated and nothing here is certified.
- Added a notification outbox with an email worker: absence and correction notices and overdue-fee reminders are queued with the change, delivered with retry/backoff and dead-lettering, skipped if the recipient is no longer linked or turned email off, and held during quiet hours. Emails never contain learner names or details. Staff see delivery status at `/api/v1/notifications`; people set preferences under Security.
- Added academic years, terms and holidays, one active year at a time, classes linked to a year, and a rollover (preview, then atomic and idempotent commit) with class mapping, promotion, retention and graduation. Archived years are read-only; their attendance and invoices stay as they were. API only for now (`/api/v1/academic/*`); no screen yet.
- Added password reset by email (single-use, expiring, non-enumerating), TOTP two-step sign-in with recovery codes and owner-assisted recovery, a Security page (devices, sign out one/all, change password), optional `REQUIRE_STAFF_MFA`, and `TRUST_PROXY=0` for direct exposure. Password change/reset and MFA changes end other sessions. See docs/wiki/18.
- Added encrypted backup, restore and restore-drill scripts (`deploy/`), an owner-only audited tenant export (`GET /api/v1/export`) and a backup and recovery guide.
- Fixed attendance edits being lost: edits made while a save is in flight are now kept (only acknowledged entries are removed from the draft), and out-of-order API responses can no longer replace the selected date's roster. Refresh failures now show a banner next to the existing roster, and saving is blocked while a reload is running. Browser regression test: `e2e/attendance-race.mjs`.
- Updated Next.js (16.5.0), `@hono/node-server`, `puppeteer-core` 26 and transitive packages; the production build works again. The remaining `@hono/node-server` advisory (GHSA-rmxm-3fg6-px4f) affects only `serveStatic`, which SchoolKick does not use; the fix needs a 2.x major and is deferred.
- Added opt-in `HSTS_MAX_AGE` (seconds): sends host-only `Strict-Transport-Security` (no includeSubDomains or preload) on HTTPS requests.
- CI now also runs `npm audit` for runtime dependencies and the attendance browser check; container publishing requires the full CI to pass on the same commit and labels the image with its source revision.
- Added animated hero and install-terminal SVGs (README, home page), Ubuntu/Debian one-command and CasaOS routes on the install page, corrected the deb installer port (3847), and a CasaOS manifest with healthcheck, screenshots and setup tips.

- Added five recorded workflow clips (`docs/gifs/`, re-recordable with `e2e/gifs.mjs`) and a second animated README component; replaced the stale demo GIF. Hero attendance figure now counts up (not under reduced motion); loading states use skeletons; theme choice is a segmented control; CSV import textarea is full width.
- Content-Security-Policy now allows exactly one hashed stylesheet that React Aria injects at runtime (no `unsafe-inline`).
- Redesigned the signed-in app on BoardUI's free, MIT-licensed design system (Tailwind CSS v4, React Aria): floating sidebar, neutral/blue token system with a proper dark mode, pill segmented controls, rounded panels and tables, an avatar account row, and a Ctrl/Cmd+K command palette for pages, theme, role switching and sign-out. All screenshots retaken. Third-party notices added.
- Fixed low-contrast text on the teacher "Take attendance" button, the cramped guardian two-week strip (weekday labels now sit above the marks; present is shown as a check), the unreadable stacked fee actions (now clear expandable panels) and overlapping date labels on the mobile attendance chart.
- Standardized new source, Docker and package configurations on app port 3847; configured host port overrides are preserved.
- Added a current-source one-command installer with generated database credentials, readiness checks and existing-installation protection.
- Expanded the installation page with complete setup commands and the older Debian package’s port distinction.

## 0.3.0 — 2026-11-03

### Added

- Exam registration with subject selection, registration windows, attendance eligibility, fee tracking and hall tickets.
- Office-confirmed UPI QR payment records, receipt verification and refund approval alongside cash payment records.
- A Next.js product website with installation guidance, product documentation, screenshots, privacy, security, accessibility and legal pages.
- AI-readable product guides at `/llms.txt` and `/llms-full.txt`, a public OpenAPI route map and an AI access page that explains privacy boundaries.
- A mobile-first demo GIF, refreshed social preview and GitHub issue forms.

### Changed

- Updated the README with current feature scope, installation steps, screenshots, contribution guidance and the AGPL-3.0-only license.
- Added a GitHub Actions workflow for the web build, type checks and PostgreSQL integration tests.
- Updated public product descriptions for exam registration and office-confirmed payments.

### Limits

- Card and bank payment provider integrations, marks entry, result release, messaging, timetable, email password reset, teacher QR check-in, learning content and native mobile apps are not included.
- The OpenAPI document lists routes and access requirements; request and response schemas are incomplete.
- No independent security, accessibility or legal audit has been completed.
