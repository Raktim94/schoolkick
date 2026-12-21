# SchoolKick: what is missing, and why the workflow feels wrong (research, 2026-12-21)

Purpose: find out what schools and teachers complain about in school software, compare that with what SchoolKick does today, and turn the gaps into issues and work.

## Honest scope of the research

- **Reddit could not be read.** The search tool refused `reddit.com` ("domains not accessible"), and general searches returned no Reddit threads. Nothing below is quoted from Reddit. Someone with browser access should add r/Teachers, r/k12sysadmin, r/edtech, r/IndiaTeachers and r/schoolsystems threads (issue: "Add direct Reddit evidence").
- **Quora** was reachable through search. The threads found are old (several are years old) and anecdotal.
- **Capterra and G2 reviews** are the most useful evidence: they are written by real teachers and principals. They span 2017 to 2026.
- Vendor blogs are marketing. They are used only where they agree with reviews.
- The India figures (percent of staff time lost, APAAR counts) come from secondary sources and are marked unverified.

## What users complain about

| # | Theme | Evidence | Source |
|---|-------|----------|--------|
| 1 | **Too many clicks and screens for routine work** (attendance, grades) | Infinite Campus, TeacherEase, Alma ("way too many keystrokes to input grades"), Sycamore ("finding a feature usually requires several clicks, and it may not be where you'd expect"), FACTS ("each tool opens a new tab"); Boston teachers filed union complaints about steps and clicks | [Capterra Infinite Campus](https://www.capterra.com/p/188836/Infinite-Campus/reviews), [TeacherEase](https://www.capterra.com/p/246639/TeacherEase/reviews/), [Alma](https://www.capterra.com/p/133283/Alma/reviews/?page=13), [FACTS](https://www.capterra.com/p/10027963/FACTS-Student-Information-System/reviews/), [Boston Globe](https://www.bostonglobe.com/metro/2012/11/23/with-click-boston-teachers-track-attendance-and-grades-new-online-system/qF0Y42QxtkdS27E9nTWUiI/story.html) |
| 2 | **Double entry** | NYC teachers fill the same attendance twice | [Chalkbeat](https://chalkbeat.org/newyork/2024/03/15/nyc-app-gama-has-proved-dysfunctional-for-teachers-students-parents) |
| 3 | **Bought by admins, used by teachers** | "An SIS chosen for admin features and ignored for teacher UX produces unreliable data, low adoption and friction" (vendor, but matches reviews) | [Alma FAQ](https://www.getalma.com/what-teachers-need-from-a-student-information-system/) |
| 4 | **Software forces the school to change its routine, so staff bypass it** | Quora answer on Indian schools | [Quora](https://www.quora.com/Why-is-there-so-much-school-management-software-available-in-India-yet-schools-are-not-using-them) |
| 5 | **Feature bloat and price for small schools** | Many modules, per-student pricing, hidden implementation cost | same Quora thread |
| 6 | **Weak onboarding, migration takes longer than promised, staff revert to paper** | Quora; Tally article lists migration of students, fee history, staff and ledgers | Quora, [Tally](https://tallysolutions.com/erp-software/which-erp-is-suitable-for-indian-schools-or-educational-institutes-for-fee-accounting-and-basic-finance/) |
| 7 | **Data entry looks like extra work with no payoff for teachers** | Quora | Quora |
| 8 | **Low parent smartphone use, unreliable internet and power** | Quora | Quora |
| 9 | **Easy to delete or mistype records; lost grades** | QuickSchools reviews | [Software Advice](https://www.softwareadvice.com/ca/k-12/quickschools-profile/reviews/) |
| 10 | **Fragmented communication, data silos, fee-collection delays, manual records** | Classter, Edsby, Schoolites, Edumerge (vendors) | [Classter](https://classter.com/blog/edtech/7-biggest-challenges-affecting-education-management), [Edsby](https://www.edsby.com/biggest-management-challenges-addressed-by-k12-school-management-systems/commentary/), [Edumerge](https://www.edumerge.com/blog/school-administration-challenges-in-india) |
| 11 | **Hard to find things; features not where you expect** | Sycamore, FACTS reviews | Capterra |
| 12 | **Trust: vendors vanish after the sale; unsure where student data lives** | Quora | Quora |

Practical test from the vendor literature worth adopting as an acceptance test: *can a teacher finish the task on a phone while walking to the car?* ([ClassReach](https://classreach.com/blog/why-school-management-software-should-feel-simple-not-overwhelming)).

## India-specific requirements (affects the main audience)

- **APAAR ID**: schools generate it from the UDISE+ Student Module, with parental consent for minors; linked to PEN and DigiLocker. Reported as mandatory for Classes 1 to 12 in 2026-27 (secondary source, unverified). Sources: [CBSE circular](https://www.cbse.gov.in/cbsenew/documents/Circular_Implementation_APAAR_ID_24012025_HINDI.pdf), [UDISE+ 2026-27 explainer](https://educationforallinindia.com/udise-2026-27-answers-to-the-questions-parents-teachers-and-school-heads-are-actually-asking/).
- **UDISE+ export/compliance** is a recurring pain point in vendor lists (Schoolites, Edumerge).
- **NEP 2020 holistic progress card** (competency based) and **PARAKH**: no official software specification was found; needs a check against state circulars.
- Offline-first matters: weak internet and power came up repeatedly.

## What SchoolKick already does well

Breadth is large (46 server modules, about 48 web screens): attendance with a kept correction history, offline attendance, fees with UPI QR, exams, report cards, admissions, timetable, transport, library, hostel, roles, imports, MCP and website API, i18n, PWA. It is self-hosted and free, which answers the price and trust complaints.

## What is wrong with the workflow (from reading the code, 2026-12-21)

1. **The menu is a feature list, not a job list.** An owner sees about 40 destinations grouped as Today, People, Teaching, Money, School life, Admin. Users must know which screen holds the job. This is complaint #1 and #11.
2. **No SOPs.** Setup is a five-step wizard, but after it nothing guides the recurring jobs: start of year, admissions to enrolment, daily attendance, monthly fee cycle, exam to report card, year end. Users have to remember the order, and the order matters (a fee plan needs a class; a report card needs approved marks).
3. **The dashboard shows stale text.** "Needs a decision" still says "screen planned (#28)" for fee concessions, marks, admissions and messages, but those screens now exist. This looks broken to a new user.
4. **Decisions queue does not link to the work.** Items without a `to` are dead ends.
5. **Role dashboards differ in quality.** Finance, teacher and guardian homes are thinner than the owner overview.
6. **The mobile bottom bar shows three items and a "More" list.** For an owner that "More" holds about 35 links.
7. **Search is a command palette on Ctrl K only.** Fine for power users; first-time users do not discover it. It searches page names, not people (learners, staff, invoices).
8. **Empty states are good in places, inconsistent in others.**
9. **No "next step" after an action.** After importing learners, nothing says "now give them a fee plan". After approving marks, nothing says "now release them".
10. **Accessibility and performance have not been independently audited** (README says so).

## UI and framework state

Stack today: React 19, Vite 6, Tailwind 4, react-aria-components, Remix icons, a command palette, lazy-loaded screens, strict CSP, light/dark. This is already current. The gaps are not framework choices; they are information architecture and flow. Direction (no rewrite needed):

- Task-based navigation and a role "home" that is a worklist.
- Reuse react-aria components for tables, comboboxes and dialogs rather than hand-built ones.
- Global search over records, not just pages.
- Inline "next step" cards (SOP engine) driven by data state.
- View Transitions API for page changes; `prefers-reduced-motion` respected (already partly done).
- Keep the strict CSP: no inline styles or scripts.

## Gaps against "best school software in the world" (candidate list)

Ordered by how often the research pointed at them.

1. SOP playbooks and next-step guidance (this work).
2. Task-based navigation, global record search.
3. Teacher speed: one-screen attendance and marks with keyboard grid entry; remove double entry.
4. UDISE+ and APAAR export; NEP holistic progress card template.
5. Parent channel for low-smartphone families: SMS/WhatsApp-style delivery adapters and printable fallbacks (partly present: QR sheets).
6. Onboarding that migrates from the competitors' export formats (Tally, common Indian ERPs).
7. In-app help linked to each screen; short action-only tutorial videos.
8. Undo and soft delete on every destructive action (QuickSchools complaint).
9. Independent accessibility and security audit.
10. Real-device and real-provider testing (payment gateways, SMTP, push), currently untested.

## Work plan

Issues are filed in the repo, labelled `workflow-ux`. First delivered slice (this session): playbooks screen (SOPs with live status), cleaned navigation, fixed stale dashboard text, next-step cards. Everything else stays open as issues.
