# SchoolKick workflow-UX programme: progress

Read this first after any context reset, then `git log -20`, then continue from the first unfinished item.

## Environment (macOS)
- Throwaway Postgres 16 on port 54329 (data dir under /tmp/pgsk.*, started in an earlier session; if gone: `initdb -U postgres -A trust` in a short /tmp dir, `pg_ctl -o "-p 54329 -k <dir> -c listen_addresses=127.0.0.1"`).
- `export TEST_ADMIN_URL=postgres://postgres@127.0.0.1:54329/postgres`
- Binaries: /opt/homebrew/opt/postgresql@16/bin
- Chrome for e2e: `CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"`
- Commands: `npm run typecheck`, `npm test`, `node scripts/i18n-check.mjs`, `npm run build`, `npm run e2e`.

## Baseline (2026-12-21, commit 27126a8)
- typecheck, i18n lint, build pass. Server tests: 120 of 121 pass.
- Failing: `server/test/reports.test.ts` (attendance report row order). Query already has `ORDER BY c.name, l.name`; the order of `=cmd|calc` vs `Ben` depends on the database collation (macOS libc sorts punctuation first, glibc on CI ignores it). Not a missing ORDER BY, so left alone; assertion not weakened.
- Web bundle (vite, main chunk): index JS 467,745 B (146,035 B gzip), CSS 170,016 B.

## Phases
| Phase | Status | Commits | Notes |
|---|---|---|---|
| 0 Orient | done | - | baseline above |
| 1 Bugs | done | 2f90fb7, 9ec0727, 5dee289 | CI green |
| 2 Workflow (#70 #72 #76) | done, closed | fad9f07, 1227bff, 5dee289 | CI green |
| 3 Teacher speed (#73) | done, closed | 6982fff | docs/teacher-speed.md |
| 4 Search + safety (#74 #75) | done, closed | 61a46fd | docs/destructive-actions-audit.md |
| 5 India compliance (#77 #78) | built 2026-12-22 | see git log | docs/wiki/22; official upload format and non-middle-stage card wording unverified |
| 6 UI quality (#84) | partly | see git log | own dialogs, compact layout, bundle split done; react-aria tables and forms not done |
| 7 Onboarding + help (#79 #80 #81) | built 2026-12-22 | see git log | no real Tally/ERP files, no real SMS provider, no videos |
| Profile history (#85) | built 2026-12-22 | see git log | migration 050 |

## Still open (needs people or outside access)
- #82 independent accessibility audit and real-device testing.
- #83 Reddit and forum evidence (reddit.com refuses the research tool).
- Deploys follow CI-green main (acweb workflows schoolkick.nodedr.com.yml and schoolkick-demo.yml).
- `e2e/teacher-speed.mjs` flake of 2026-12-22 (typed marks read as 0): cause was the sheet clearing typed values before its reload returned. Fixed in `web/src/Marks.tsx`; `e2e/screens-new.mjs` holds the reload back to keep it fixed.
- Main bundle: 557.01 kB (176.29 gzip) before, 327.10 kB (103.51 gzip) after splitting the palette, dialogs, help and theme switch.

## Decisions
(none yet)

## Phase 1: bugs (2026-12-21)
Method: `e2e/roles.mjs` (six roles x every menu screen x 375/1440 x light/dark: console, API status, h1 count, overflow, 16px fields, 44px targets, axe) and `e2e/errors.mjs` (every API call 500, then offline). API sweep: every parameterless GET as each of the six roles against `/roles/catalog` (no 5xx, no leak); every parameterised GET with school A's ids from school B's owner (no data returned; five routes return an empty list instead of 404).

| Bug | Status |
|---|---|
| Failed load shown as empty state ("No learners yet", "Nothing is waiting") on most screens | fixed, e2e/errors.mjs |
| Registrar on Fee plans: 403 on /fees/concessions | fixed, e2e/roles.mjs |
| Finance on Fee plans: 403 on /classes | fixed |
| Teacher on Events: 403 on /transport/routes | fixed |
| Finance home: two h1 | fixed |
| Guardian gate: 404 on /guardian/id-card when no card issued | fixed, server test gate.test.ts |
| Phone targets under 44 px; text areas under 16 px | fixed |
| Cross-school GET of five by-id routes returns 200 with an empty list (not 404) | fixed 2026-12-22, server/test/privacy.test.ts |
| reports.test.ts collation order on macOS | not a bug in code, see baseline |
Axe serious/critical: none found on any screen at either width in either theme.
Not tested in phase 1: keyboard-only walk of every screen (e2e/keyboard.mjs covers 8 screens and passes); screens that need data the seed lacks (transport, library, hostel have empty states only); real devices.

Bundle after phase 1: index JS 468,569 B (146,367 B gzip), CSS 170,359 B.
Dev loop note: restart the server after `npm run build`; it caches index.html with the old asset hashes.

## Where to resume
- Check CI on the latest main commit (`gh run list -R Raktim94/schoolkick`).
- Linux: embedded-postgres binaries work; `TEST_ADMIN_URL=postgres://postgres@127.0.0.1:54329/postgres`. Restart the server after `npm run build`.

## UI/UX and loophole audit (2026-12-22)

Findings, status and tests: `docs/ux-audit-2027.md`. Phase 1 fixes (migration 055, `modules/corrections.ts`, `web/src/Corrections.tsx`, `e2e/corrections.mjs`) done.

Done since: year end from the screens (056), exam-to-report-card job in the browser (`e2e/exam-job.mjs`), older screens translated with a lint ratchet, one type and spacing scale (`server/test/scale.test.ts`), sortable react-aria module tables, Lighthouse numbers (in the audit file), five tutorial videos, security review (tables without RLS are the sign-in tables; export carries no secrets; erasure gap fixed in 057).

Deployed 2026-12-22 (78be1a7, site and demo). Both redeploy on a schedule to the newest CI-green commit, so anything pushed here goes live by itself.
Since done: stale-save refusal (profiles, staff, India IDs, marks), unsaved-typing guard on Back/Forward and tabs, help videos, translated hints and dashboard, optional Meta WhatsApp.

Open: real phones and screen reader (#82), forum evidence (#83), UDISE+ and board formats (#77 #78), real import files (#79), a real SMS/WhatsApp account (#81),
native-speaker review of translations, stale-save checks on less-shared records (fee settings, library, hostel), help videos for other screens (#80).
