# Accessibility audit

**Automated, 2026-12-08** (`e2e/screens.mjs`: axe-core with the wcag2a, wcag2aa, wcag21aa and wcag22aa rule sets, run on every staff screen at 375px and 1280px, plus console-error and horizontal-overflow checks).

- 42 screens x 2 widths: **0 axe violations**.
- 1 real defect found and fixed: `/integrations` scrolled sideways on phone and desktop (the AI-assistant card grew to the width of its longest option). Fixed in `web/src/styles/app.css`; re-run clean.
- Keyboard-only flows are covered in CI by `e2e/keyboard.mjs`; the marketing site by `e2e/site-match.mjs` (axe, overflow, menu, keyboard).
- Lighthouse on sign-in: 100 / 100 / 100 (earlier pass).

**Not covered (needs a person):** a screen-reader pass with NVDA, VoiceOver and TalkBack on the core flows (sign in, attendance, marks entry, fee collection, parent home screen), and 200% zoom / forced-colours checks. Automated rules catch roughly a third of WCAG problems, so this report does not claim full WCAG 2.2 AA conformance.

Run it: start the server, then `node e2e/screens.mjs` (about 8 minutes; clear `rate_limits` between runs).
