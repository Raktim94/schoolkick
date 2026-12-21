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
| 1 Bugs | not started | | |
| 2 Workflow (#70 #72 #76) | not started | | |
| 3 Teacher speed (#73) | not started | | |
| 4 Search + safety (#74 #75) | not started | | |
| 5 India compliance (#77 #78) | not started | | |
| 6 UI quality (#84) | not started | | |
| 7 Onboarding + help (#79 #80 #81) | not started | | |

## Decisions
(none yet)
