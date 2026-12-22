<p align="center">
  <img src="docs/hero-animated.svg" alt="SchoolKick: animated overview. A class register is marked and saved, one mark is corrected, and the original entry stays in a history list" width="100%">
</p>

<p align="center">
  <a href="https://github.com/Raktim94/schoolkick/blob/main/LICENSE"><img alt="License: AGPL-3.0-only" src="https://img.shields.io/github/license/Raktim94/schoolkick"></a>
  <img alt="Version 0.5.0 in source" src="https://img.shields.io/badge/version-0.5.0%20(early%20release)-blue">
  <img alt="Node.js 22.18 or newer" src="https://img.shields.io/badge/node-%E2%89%A522.18-339933">
  <img alt="PostgreSQL 16" src="https://img.shields.io/badge/postgresql-16-336791">
  <a href="https://github.com/Raktim94/schoolkick/actions/workflows/ci.yml"><img alt="CI status" src="https://github.com/Raktim94/schoolkick/actions/workflows/ci.yml/badge.svg"></a>
  <a href="deploy/docker-compose.casaos.yml"><img alt="CasaOS and ZimaOS import" src="https://img.shields.io/badge/CasaOS%20%2F%20ZimaOS-import-1F6FEB"></a>
  <img alt="Self-hosted" src="https://img.shields.io/badge/self--hosted-yes-174b3b">
  <a href="CONTRIBUTING.md"><img alt="PRs welcome" src="https://img.shields.io/badge/PRs-welcome-brightgreen"></a>
  <a href="docs/wiki/README.md"><img alt="Documentation" src="https://img.shields.io/badge/docs-wiki-informational"></a>
</p>

<p align="center">
  <a href="https://schoolkick-demo.nodedrdev.com/app/"><b>Try the demo</b></a> &nbsp;·&nbsp;
  <a href="#install"><b>Install in one command</b></a> &nbsp;·&nbsp;
  <a href="docs/wiki/README.md"><b>Read the docs</b></a> &nbsp;·&nbsp;
  <a href="docs/roadmap.md"><b>View the roadmap</b></a>
</p>

<p align="center">
  <sub>Maintainer: <a href="https://www.raktimranjit.com/"><b>Raktim Ranjit</b></a> &nbsp;·&nbsp; <a href="https://schoolkick.nodedr.com/">Website</a> &nbsp;·&nbsp; <a href="#what-works-today">What works today</a> &nbsp;·&nbsp; <a href="#install">Quick start</a> &nbsp;·&nbsp; <a href="#see-schoolkick">Screenshots</a> &nbsp;·&nbsp; <a href="docs/wiki/README.md">Docs</a> &nbsp;·&nbsp; <a href="CONTRIBUTING.md">Contributing</a> &nbsp;·&nbsp; <a href="docs/roadmap.md">Roadmap</a></sub>
</p>

<p align="center">
  <a href="https://schoolkick.nodedr.com/"><img src="https://img.shields.io/badge/Go%20to%20the%20SchoolKick%20website-schoolkick.nodedr.com-174b3b?style=for-the-badge" alt="Go to the SchoolKick website"></a>
</p>

# SchoolKick — Free, Open-Source School Management Software

**Self-hosted school attendance and administration software with a clear history of every correction.**

SchoolKick is free, open-source school management software for schools that want to run their own system. Teachers can take attendance from a phone, guardians can check linked learners in a browser, and staff can run admissions, fees, marks and report cards, timetables, transport, the library and more. Families do not need to install an app. It started as an attendance register and has grown into a broad school and college administration system; it is still early-stage software, so see [what works today](#what-works-today) and the [roadmap](docs/wiki/13-roadmap-and-modules.md) for the exact scope.

Looking for the best free school management software for your school? Compare SchoolKick’s available features, deployment requirements and current limitations below. SchoolKick is self-hosted open-source software under AGPL-3.0-only; server, backup and support costs depend on how you choose to run it.

> **Before using real learner data:** this release has had no independent security, accessibility or legal audit, and you, the operator, are responsible for HTTPS, backups, access control and local children's-data requirements. See [security, privacy and operations](docs/wiki/10-security-privacy-operations.md).

<p align="center">
  <img src="docs/features-animated.svg" alt="Animated strip of five working features: attendance, corrections, family view, fees with UPI, and CSV import" width="100%">
</p>

## What this is

**SchoolKick** is open-source, self-hosted **school attendance and administration software** for schools, colleges and coaching centres. It replaces the paper register and the attendance spreadsheet with a system that never silently overwrites a mark: when an attendance entry changes, SchoolKick keeps the original entry, the new entry, the reason, the person and the time.

It is built around one job per role, so each person sees only what they need:

- a **teacher** marks only the exceptions in a class, from a phone;
- a **guardian** opens a browser link and sees only their own learners (no app to install);
- the **office** imports learners from CSV, issues numbered fee invoices, confirms cash and UPI QR payments, prints receipts, and runs exam registration;
- the **registrar and academic staff** run admissions, the timetable, marks and report cards, transport, the library, hostel, certificates and staff records;
- the **owner** reviews the school overview and the audit log, sets roles and campuses, and runs payroll.

Your data lives in a PostgreSQL database you administer. There is no subscription, no per-student licence and no analytics or advertising tracker.

**Principles**

1. **History is never rewritten.** Corrections add to the record; they cannot edit or delete it.
2. **Each school's data is isolated.** Every table is scoped to an institution and enforced by PostgreSQL row-level security for a restricted application role.
3. **Honest scope.** What works and what does not is listed, with a named test per working item, in [`docs/traceability.md`](docs/traceability.md).
4. **Self-hosted by design.** One container plus PostgreSQL; the app container runs read-only with all Linux capabilities dropped.

## Why SchoolKick

- **A correction history nobody can edit.** Useful when attendance drives exam eligibility or fee disputes.
- **Families without another app.** Guardians use a normal browser link; learners and guardians are linked explicitly.
- **UPI-first fee collection (India).** A UPI QR payment is recorded by the guardian and confirmed by the office against the bank statement, then a PDF receipt with a verification code is issued. No gateway fees. A card or bank payment gateway is not available yet.
- **Safe imports.** CSV import shows a row-by-row preview of errors first; invalid input creates no partial records.
- **One command to run.** Ubuntu or Debian one-liner, a CasaOS/ZimaOS import, Docker Compose, or from source.
- **Small and inspectable.** TypeScript, Hono, React and PostgreSQL; AGPL-3.0-only source you can read.

## How to use SchoolKick

1. **Install it** with one of the [install routes](#install) and open `http://<server>:3847/app/`.
2. **Create your institution.** The first sign-in creates the school and the owner account. After that, nobody can create another school without an invitation (`ALLOW_SIGNUP`: `first` default, `0` never, `open` anyone, for public demos only).
3. **Add classes and people.** Create classes and teacher accounts; add learners one by one or import a CSV (`name`, `external_id`, `guardian_email`) and fix any row the preview flags.
4. **Link guardians.** Each learner is linked to a guardian account, who then sees only that learner.
5. **Take attendance.** A teacher opens a class on a phone, marks the exceptions and saves. To change a saved mark they enter a reason; the original stays in the history.
6. **Run fees.** Finance creates invoices, records cash or confirms a guardian's UPI payment, and the guardian can download the receipt.
7. **Register exams.** The registrar opens a registration window; eligibility uses attendance and fees; hall tickets are generated with room, seat and time.
8. **Enter marks.** Teachers enter marks per assessment; a registrar approves and releases them, and report cards are issued from released marks.
9. **Review.** The owner checks the overview and the audit log of recent changes.

## What works today

Each item is backed by a named test in the status ledger, [`docs/traceability.md`](docs/traceability.md) (last reviewed 2026-11-04; the lists below were updated 2026-12-06 and the ledger is being brought up to date).

- **Class attendance:** mark exceptions, save a register from a phone. Drafts made offline are sent when the connection returns, and rosters of all your classes are kept on the phone after sign-in.
- **Kept correction history:** a changed mark needs a reason; the original entry, new entry, person and time are preserved and cannot be edited or deleted.
- **Guided workflow:** a short menu per role (at most seven entries, every common task within two clicks), a searchable Modules page, a "Needs you today" worklist for teachers, finance and parents, Playbooks (standard procedures with live status, including a teacher's day and a family's), and one next-step card after a completed action. See [menu, playbooks and next steps](docs/wiki/21-menu-playbooks-next-steps.md).
- **Family view:** guardians see only linked learners, with attendance, fees, exams, report cards, events (with yes/maybe/no answers) and conversations with teachers. Learners aged 13 and over can have their own sign-in.
- **People and records:** learner profiles with a 30-day summary and append-only staff notes, households and custody restrictions, ID cards, admissions pipeline with waitlist, CSV and import centre, staff records and leave, data-rights requests.
- **Fees:** fee plans with instalments, concessions needing a second approver, class-wide invoicing, cash and UPI QR payments confirmed by the office, PDF receipts with a verification code, refunds, reconciliation, accounting CSV, and a guardian statement. Online card or bank checkout exists only against a **test provider**; no live payment gateway has been run.
- **Academics:** years and terms with rollover, a conflict-free timetable with substitutions, homework, notices, exam schedule and hall tickets, marks entry with submit, approve and release, versioned report cards with a mark sheet PDF, and college programmes, transcripts, faculty and placements.
- **Progress cards and India records:** a competency card in the shape of the PARAKH Holistic Progress Card (not board certified), and PEN, APAAR ID and UDISE code with parental consent and a CSV working list (not an official upload format). [Details](docs/wiki/22-progress-cards-and-india.md).
- **Moving in and reaching families:** imports that recognise common column names, fee slip and notice printing, and SMS or WhatsApp through your own provider webhook (tested against a mock only). [Importing](docs/wiki/23-moving-from-another-system.md), [messaging](docs/wiki/24-messaging-and-printing.md).
- **Operations:** transport (routes, stops, vehicles, riders, expiring documents, route fees), library (catalogue, issue and return, fines, reservations, stock check), hostel, welfare, inventory, certificates, gate and ID checks, multiple campuses, custom roles, payroll with locked monthly runs, and scheduled reports.
- **Accounts and security:** password reset by email, TOTP two-step sign-in, per-device sessions, optional web push notices, encrypted backup and restore scripts, row-level security per institution, audit log.
- **Languages:** the interface is available in English and ten more languages (Chinese, Hindi, Spanish, French, Arabic, Bengali, Portuguese, Russian, Urdu, Indonesian), right-to-left for Arabic and Urdu. These are drafts: navigation, headings, sign-in and common buttons are translated, many screen bodies and all emails and PDFs are still English, and no native speaker has reviewed them.
- **Self-hosted data** in PostgreSQL you administer; the container runs read-only.

**Not available yet:** a live payment gateway (adapters have only run against a test provider), learner photos on ID cards, regulator-specific report templates, a manual screen-reader accessibility audit, teacher QR check-in, GPS tracking, learning content and native apps. Details: [what works today](docs/wiki/02-what-works-today.md), the [school and college operations ledger](docs/wiki/20-school-and-college-operations.md) and the [feature catalog](docs/wiki/15-feature-catalog.md).

## Who it is for

| Role | Today they can |
|---|---|
| Administrator (owner) | Set up the institution, accounts and classes; review overview, audit log; approve refunds |
| Registrar | Manage learners, classes, imports and exams |
| Teacher | Take and correct attendance for assigned classes |
| Finance | Invoice, record cash/UPI, reconcile, request refunds |
| Parent or guardian | See linked learners, pay or check fees, register for exams |

Permissions in detail: [roles and data boundaries](docs/wiki/04-roles-and-permissions.md).

## See it work

Recorded from the running app with fictional demonstration data. Each clip comes from `e2e/gifs.mjs`, so it can be re-recorded after any UI change.

| Teacher: attendance and a kept correction | Family: today, fees and exams |
|---|---|
| ![Teacher takes a class register on a phone, saves it, then corrects one mark with a reason that is kept in the history](docs/gifs/attendance.gif) | ![Guardian signs in on a phone and sees only their own learner, a corrected mark, fees and exam registration](docs/gifs/family.gif) |

| Fees: UPI payment confirmed by the office | Import: CSV preview before anything is saved |
|---|---|
| ![Guardian pays a fee with a UPI QR code and enters the transaction ID; finance confirms it against the bank statement and a receipt is issued](docs/gifs/upi-payment.gif) | ![Owner pastes a CSV, sees the problem row in the preview, fixes it and imports two learners](docs/gifs/csv-import.gif) |

| Overview, Ctrl+K search and dark theme |
|---|
| ![Owner overview with an animated attendance figure, then a Ctrl+K command palette to jump to Fees, then the dark theme](docs/gifs/overview-palette.gif) |

## Screenshots

All names and records in screenshots are fictional demonstration data. They are retaken from the running app by `e2e/run.mjs`, `e2e/fees.mjs` and `e2e/module-shots.mjs`.

![SchoolKick school overview on desktop in the redesigned interface](docs/screenshots/dashboard-desktop.png)

| Fees (finance) | Teacher register on a phone | Family view on a phone |
|---|---|---|
| ![SchoolKick fees list for finance staff with status pills and invoice actions](docs/screenshots/fees-staff-desktop.png) | ![SchoolKick teacher roster on a phone](docs/screenshots/teacher-roster-mobile.png) | ![SchoolKick guardian view on a phone](docs/screenshots/guardian-mobile.png) |

| Learner profile | Marks entry |
|---|---|
| ![SchoolKick learner profile with thirty-day attendance, fees, guardians and staff notes](docs/screenshots/app-learner-desktop.png) | ![SchoolKick mark sheet with a status and score for each learner](docs/screenshots/app-marks-desktop.png) |

| Transport | Library | Events |
|---|---|---|
| ![SchoolKick transport routes with timings, stops and riders](docs/screenshots/app-transport-routes-desktop.png) | ![SchoolKick library catalogue with copies on the shelf](docs/screenshots/app-library-desktop.png) | ![SchoolKick school events with answer counts](docs/screenshots/app-events-desktop.png) |

More, at phone, tablet and desktop sizes, on the [screenshots page](https://schoolkick.nodedr.com/screenshots).

## Install

Choose the path that matches your setup. The [installation guide](https://schoolkick.nodedr.com/get-started) includes requirements, current test status and follow-up steps.

<p align="center">
  <img src="docs/install-animated.svg" alt="Animated terminal: one curl command installs SchoolKick on Ubuntu or Debian and prints the address to open" width="100%">
</p>

### One command (Ubuntu / Debian, amd64 and arm64)

```sh
curl -fsSL https://schoolkick.nodedr.com/install-linux.sh | sudo bash
```

Installs Docker if missing, downloads the latest release `.deb`, verifies its SHA-256 checksum, installs it and starts SchoolKick at http://localhost:3847. Settings live in `/etc/schoolkick/schoolkick.env`. **Review [the script](packaging/deb/install-linux.sh) before piping it to a shell.**

### CasaOS / ZimaOS

In CasaOS choose **App Store → Custom Install → Import**, paste the contents of [`deploy/docker-compose.casaos.yml`](deploy/docker-compose.casaos.yml) and click **Install**. It uses the multi-arch image tag pinned in the file (published by the release workflow), keeps PostgreSQL private (no published port), stores data under `/DATA/AppData/schoolkick/` and adds a tile that opens `http://<your-box>:3847/app/`. Change the database password in the file before first start if the box is reachable by others.

### One command (Docker, builds from source)

Requires Bash, Git, curl, OpenSSL and Docker with Compose v2. On Windows, use WSL with Docker Desktop integration.

```sh
curl -fsSL https://schoolkick.nodedr.com/install.sh | bash
```

This builds the current main branch, generates a database password, and starts the app at http://localhost:3847/app/. It creates a new `schoolkick` directory and refuses to overwrite an existing installation. **Review [the script](packaging/install.sh) before piping it to a shell**, as you would any installer.

### Docker Compose

```sh
git clone https://github.com/Raktim94/schoolkick.git
cd schoolkick
cp deploy/.env.example deploy/.env
```

Set a strong `POSTGRES_PASSWORD` and the external `SITE_URL` in `deploy/.env`, then start the application:

```sh
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
curl http://localhost:3847/readyz
```

The ready endpoint returns `{"ok":true}` when the server is accepting requests. Open `http://localhost:3847/app/` to create the first school owner. Configure HTTPS before inviting staff or families.

### From source

Needs Node.js 22.18+, npm and PostgreSQL 16.

```sh
git clone https://github.com/Raktim94/schoolkick.git
cd schoolkick
npm install
npm run build
createdb schoolkick
DATABASE_URL=postgres://user:pass@localhost:5432/schoolkick npm start
```

Then open `http://localhost:3847/app/`. Database migrations run when the server starts. The migration connection needs permission to create the restricted `campusos_app` role.

## First day setup

1. Create the school owner account during first sign-in.
2. Open **Set up** in the sidebar. Five short steps, each one a CSV saved from a spreadsheet (or a few typed lines):
   classes, teachers with their classes, students with their class and parents, any parents still missing, invitations.
   Every file is checked first and says in plain words what it will create; nothing is saved if any row is wrong.
3. People choose their own passwords from an invitation email (set `SMTP_URL`) or with *Forgot your password?*.
4. Take attendance as a teacher, then sign in as a parent to review the linked student view.

Connecting your own website (teacher, student, parent and administrator sign-in, enrolment by API) or an AI assistant (MCP server at `/mcp`)
is covered in [docs/wiki/20-website-and-ai.md](docs/wiki/20-website-and-ai.md).

The [full documentation](https://schoolkick.nodedr.com/docs) covers operations, hosting and API details.

## Privacy, security and accessibility

The app uses a protected session cookie and includes no advertising trackers or analytics. Controls and gaps are listed in [`SECURITY.md`](SECURITY.md) and the [security page](docs/wiki/10-security-privacy-operations.md); notably there is no independent audit yet and no incident-response process. Accessibility work is partial: automated checks (axe, keyboard-only and Lighthouse on sign-in) only, no manual screen-reader pass or specialist audit ([details](docs/wiki/12-design-and-accessibility.md)). Do not use the hosted demonstration for real learner information. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md), not in public issues. Read the [privacy notice](https://schoolkick.nodedr.com/privacy), [accessibility statement](https://schoolkick.nodedr.com/accessibility) and [legal information](https://schoolkick.nodedr.com/legal).

**Backups and restore:** encrypted backup, restore and restore-drill scripts ship in `deploy/` ([guide](docs/wiki/17-backup-and-recovery.md)); practise a restore before relying on it.

## Documentation

[Wiki index](docs/wiki/README.md) · [Roadmap](docs/roadmap.md) · [Status ledger](docs/traceability.md) · [Architecture](docs/architecture.md) · [Design system](docs/design.md) · [API and integrations](docs/wiki/09-api-and-integrations.md) · [Website and AI](docs/wiki/20-website-and-ai.md) · [Research sources](docs/wiki/14-research-sources.md) · [AI implementation brief](docs/AI-IMPLEMENTATION-BRIEF.md) · [Changelog](CHANGELOG.md) · [Website](https://schoolkick.nodedr.com/)

## Support

Questions and bugs: [open an issue](https://github.com/Raktim94/schoolkick/issues) (never include real learner data). Vulnerabilities: see [SECURITY.md](SECURITY.md).

## FAQ

**Is there a free, open-source school attendance software I can self-host?**
Yes. SchoolKick is licensed AGPL-3.0-only. Install it on Ubuntu or Debian with one command, import it into CasaOS or ZimaOS, or use Docker Compose.

**Does it keep a history of attendance corrections?**
Yes. A changed mark needs a reason. The original entry, the new entry, the person and the time are kept and cannot be edited or deleted.

**Do parents need to install an app?**
No. Guardians sign in from a phone or computer browser and see only their linked learners' attendance, fees and exams.

**Can I collect school fees with UPI?**
You can record cash and UPI QR payments. A guardian submits the UPI transaction ID and the office confirms it against the bank statement before a receipt is issued. A card or bank payment gateway is not available yet.

**Can I import students from Excel?**
Export the sheet as CSV with `name`, `external_id` and `guardian_email` columns. SchoolKick previews every row and reports problems before saving anything.

**Does it handle marks, report cards, timetables or messaging?**
Yes. Teachers enter marks, a registrar approves and releases them, and report cards are issued from released marks. There is a conflict-free timetable, parent-teacher conversations, events and notices. Board-specific report formats are not provided or certified. See the [roadmap](docs/roadmap.md) for what is still open.

**Can I run it on a Raspberry Pi, NAS or home server?**
Yes, the Docker image targets amd64 and arm64, and the [CasaOS/ZimaOS manifest](deploy/docker-compose.casaos.yml) installs it as an app.

**Is it safe for real children's data?**
It has had no independent security, accessibility or legal audit. It does offer two-step sign-in and email password reset. You are responsible for HTTPS, backups and local data-protection rules. Read [security, privacy and operations](docs/wiki/10-security-privacy-operations.md) first.

**Does it work offline?**
It is self-hosted, so it runs on your own network without any cloud service. A teacher's phone keeps class rosters and queues attendance drafts while the connection is down and sends them when it returns; most other screens need to reach the server.

**Who makes it?**
[Raktim Ranjit](https://www.raktimranjit.com/projects/schoolkick) for [NodeDR Infotech](https://www.nodedr.com/). See also the [SchoolKick case study](https://www.raktimranjit.com/projects/schoolkick).

## More from NodeDR

[OrderRestro](https://github.com/Raktim94/nodedr-restaurant-pos) (restaurant POS) · [Rechvix](https://rechvix.nodedr.com/) (GST billing) · [KinetiRx](https://kinetirx.nodedr.com/) (pharmacy) · [Submify](https://submify.nodedr.com/) (forms) · [all products](https://www.nodedr.com/).

**Topics:** school management software, school attendance app, open source school ERP, self-hosted, guardian portal, school fee management, UPI QR, exam registration, CSV import, PostgreSQL, TypeScript, CasaOS, ZimaOS, Docker.

## Technology

- **Web application:** React, TypeScript, Vite, Tailwind CSS v4 and the free [BoardUI](https://www.boardui.com/) components (MIT; see [third-party notices](THIRD-PARTY-NOTICES.md))
- **Public website:** Next.js static export, TypeScript and React
- **API and web server:** Node.js, Hono and PostgreSQL
- **Mobile packaging:** Capacitor
- **Deployment:** Docker Compose; Debian package installer for supported Linux systems

## Development

```sh
npm install
npm run build
npm run typecheck
```

The API tests use PostgreSQL. Set `TEST_ADMIN_URL` to a disposable PostgreSQL database before running `npm test`. Browser end-to-end checks also need a running app and Chrome; see [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Contributing

Bug reports, accessibility feedback, documentation improvements and code contributions are welcome. Start with [`CONTRIBUTING.md`](CONTRIBUTING.md), read [`SECURITY.md`](SECURITY.md) for vulnerability reports and open a focused issue for larger changes.

## License and maintainer

SchoolKick is licensed under the **GNU Affero General Public License v3.0 only (AGPL-3.0-only)**. See [`LICENSE`](LICENSE). If you run a modified version for other people over a network, the license requires you to offer those users the corresponding source code. The SchoolKick name and logo are not granted under the software license. See [`COMMERCIAL-LICENSE.md`](COMMERCIAL-LICENSE.md) for the separate commercial licensing contact.

Maintained by [Raktim Ranjit](https://www.raktimranjit.com/) for **NODEDR INFOTECH PRIVATE LIMITED** (India CIN: **U62091WR2026PTC294027**). Company details: [nodedr.com](https://www.nodedr.com/).

---

Built for a clearer school day by [Raktim Ranjit](https://www.raktimranjit.com/) · [NODEDR INFOTECH PRIVATE LIMITED](https://www.nodedr.com/) (CIN: U62091WR2026PTC294027).
