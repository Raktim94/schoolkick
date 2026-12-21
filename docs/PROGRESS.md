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
| 1 Bugs | in progress | see below | sweep + fixes done, open list below |
| 2 Workflow (#70 #72 #76) | not started | | |
| 3 Teacher speed (#73) | not started | | |
| 4 Search + safety (#74 #75) | not started | | |
| 5 India compliance (#77 #78) | not started | | |
| 6 UI quality (#84) | not started | | |
| 7 Onboarding + help (#79 #80 #81) | not started | | |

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
| Cross-school GET of five by-id routes returns 200 with an empty list (not 404) | open, low (no data exposed) |
| reports.test.ts collation order on macOS | not a bug in code, see baseline |
Axe serious/critical: none found on any screen at either width in either theme.
Not tested in phase 1: keyboard-only walk of every screen (e2e/keyboard.mjs covers 8 screens and passes); screens that need data the seed lacks (transport, library, hostel have empty states only); real devices.

Bundle after phase 1: index JS 468,569 B (146,367 B gzip), CSS 170,359 B.
Dev loop note: restart the server after `npm run build`; it caches index.html with the old asset hashes.
