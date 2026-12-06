# What schools and colleges do, and where SchoolKick stands (2026-12-05)

> **Update 2026-12-06:** most rows marked API or Missing below have since shipped with screens (issues 34-36, 38, 41, 42, 45-50, 55-57 and the fees refactor, 16, are closed). Still open: 19 (HSTS is a hosting decision), 22, 43/44/52/53/54/59 in part (photos need a consent decision, regulator formats need real templates, translations need native review, no manual screen-reader pass), 58 (needs payment-provider sandbox accounts). The issue tracker is the authority; this table is not re-audited row by row.

Status: **Done** = works with a screen · **API** = built and tested, no screen yet · **Missing** = not built (issue linked).
Issue numbers refer to github.com/Raktim94/schoolkick/issues.

## 1. Admissions and records
| Work | School | College | Status |
|---|---|---|---|
| Enquiries, applications, offers, waitlist, enrolment | yes | yes | API (screens #27) |
| Document checklist | yes | yes | API |
| Learner profile with history, siblings, ID fields, notes | yes | yes | Basic only → #32 |
| Guardians, custody restrictions, emergency contacts | yes | rare | API (screens #29) |
| Transfer, graduation, alumni | yes | yes | Missing → #32, #42 |
| Certificates (bonafide, transfer, character) | yes | yes | Missing → #50 |
| Bulk import (learners) | yes | yes | Done; other data → #55 |

## 2. Academics
| Work | School | College | Status |
|---|---|---|---|
| Academic year, terms, holidays, rollover | yes | yes | API (screens #24) |
| Classes, teachers, enrolment | yes | – | Done |
| Programmes, courses, credits, prerequisites, sections, registration | – | yes | Missing → #39 |
| Timetable, rooms, substitutions | yes | yes | API (screens #26) |
| Daily attendance with corrections | yes | – | Done |
| Lesson attendance | some | yes | API |
| Homework, lesson plans, syllabus coverage | yes | some | Missing → #37 |
| Assessments, marks, moderation, release | yes | yes | API (screens #25) |
| Report cards | yes | – | API |
| GPA/CGPA, transcripts, backlogs, degree audit | – | yes | Missing → #40 |
| Exam registration and hall tickets | yes | yes | Done |
| Exam timetable, seating, invigilation, analytics | yes | yes | Missing → #38 |

## 3. Finance
| Work | Status |
|---|---|
| One-off and bulk invoices, receipts, refunds with approval, reconciliation, UPI/cash | Done |
| Fee structures, instalments, concessions, accounting CSV, guardian statement | API (screens #28) |
| Online gateway adapters | Sandbox only → #58 |
| Payroll preparation | Missing → #34 |
| Purchasing, inventory, assets, canteen | Missing → #49 |

## 4. People and operations
| Work | Status |
|---|---|
| Staff records, leave, staff attendance, duty rosters | Missing → #33 |
| Custom roles, campus/department scoping | Missing → #35, #36 |
| Transport routes, vehicles, fees | Missing → #45 |
| Library | Missing → #46 |
| Hostel and boarding | Missing → #47 |
| Health room, incidents, discipline | Missing → #48 |
| Gate, visitors, pickup, ID cards, QR check-in | Missing → #44 |
| Events, clubs, sports | Missing → #50 |
| Placements, internships, alumni, external scholarships | Missing → #42 |

## 5. Communication
| Work | Status |
|---|---|
| Attendance and fee notices, results notices by email, outbox, quiet hours | Done (email only; needs SMTP) |
| Announcements, circulars, events calendar, parent-teacher messaging | Missing → #43 |
| SMS and push | Missing → #54 |
| Multi-language | Missing → #53 |

## 6. Platform
| Work | Status |
|---|---|
| Sign-in security, reset, MFA, sessions, institution chooser | Done |
| Backup, restore, export | Scripts and export done; real drill pending (#12) |
| Reports and regulator exports | Missing → #52 |
| Student portal | Missing → #51 |
| Public enquiry form, API keys, webhooks | Missing → #56 |
| Data retention and deletion workflow | Partial (admissions erase) → #57 |
| PWA and offline | Partial (attendance drafts) → #54 |
| Design system and accessibility audit | #59 |

The authoritative list is the open GitHub issues; this page is a map. Numbers above are approximate pointers; the issue titles are exact.
