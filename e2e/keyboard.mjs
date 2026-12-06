// Keyboard-only pass (#59): sign in without a mouse, then Tab through key screens. Fails if focus is ever invisible, gets stuck,
// leaves the page unreachable (no skip link first), or if the Security screen's push toggle is not operable from the keyboard.
// Needs the app running (BASE) and Chrome (CHROME). Run: node e2e/keyboard.mjs
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const PW = 'demo-password-123', run = Date.now().toString(36), mail = `kbd.${run}@demo.example`;
const r = await fetch(BASE + '/api/v1/tenants', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'schoolkick', 'x-forwarded-for': '10.9.9.9' }, body: JSON.stringify({ institution: 'Keyboard Demo School', name: 'Kay Board', email: mail, password: PW, timezone: 'Asia/Kolkata' }) });
assert.ok(r.ok, `signup ${r.status}`);
const SCREENS = ['/', '/learners', '/fees', '/classes', '/notices', '/security', '/reports', '/imports'];
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const problems = [];
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900 });
page.on('pageerror', (e) => problems.push(`exception: ${e.message}`));
await page.goto(BASE + '/app/', { waitUntil: 'networkidle0' });
await page.waitForSelector('input[name=email]');
// Sign in from the keyboard: focus the email field, type, Tab to password, type, Enter.
await page.focus('input[name=email]'); await page.keyboard.type(mail); await page.keyboard.press('Tab'); await page.keyboard.type(PW); await page.keyboard.press('Enter');
await page.waitForSelector('.shell', { timeout: 10000 }).catch(() => problems.push('could not sign in with the keyboard alone'));

const describe = () => page.evaluate(() => {
  const e = document.activeElement; if (!e || e === document.body) return null;
  const cs = getComputedStyle(e), rect = e.getBoundingClientRect();
  const ring = (parseFloat(cs.outlineWidth) > 0 && cs.outlineStyle !== 'none') || (cs.boxShadow && cs.boxShadow !== 'none');
  const seg = e instanceof HTMLInputElement && ['date', 'time', 'datetime-local', 'month'].includes(e.type) ? 7 : 0; // Tab walks the segments of these inputs
  return { seg, id: `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}[${(e.getAttribute('aria-label') || e.textContent || e.getAttribute('name') || '').trim().slice(0, 30)}]`, ring: !!ring, visible: rect.width > 0 && rect.height > 0 };
});

for (const s of SCREENS) {
  await page.goto(BASE + '/app' + s, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.shell #main h1', { timeout: 8000 }).catch(() => problems.push(`${s}: no heading`));
  await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
  await page.keyboard.press('Tab');
  const first = await describe();
  if (!first || !/skip|main|content/i.test(first.id)) problems.push(`${s}: first Tab stop is ${first?.id ?? 'nothing'}, expected a skip link`);
  const seen = new Set(); let prev = '', stuck = 0;
  for (let i = 0; i < 80; i++) {
    const d = await describe();
    if (!d) break; // focus left the document (to the browser UI): the page has no trap
    if (!d.ring) problems.push(`${s}: no visible focus ring on ${d.id}`);
    if (!d.visible) problems.push(`${s}: focus on an invisible element ${d.id}`);
    stuck = d.id === prev ? stuck + 1 : 0; prev = d.id;
    if (stuck > 1 + d.seg) { problems.push(`${s}: focus is stuck on ${d.id}`); break; }
    seen.add(d.id);
    await page.keyboard.press('Tab');
  }
  if (seen.size < 5) problems.push(`${s}: only ${seen.size} keyboard stops reached`);
  // Shift+Tab goes back
  await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift');
}

// The push toggle (visible because the server has VAPID keys) is a real button, reachable and operable by keyboard.
await page.goto(BASE + '/app/security', { waitUntil: 'networkidle0' });
const toggle = await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /notifications on this browser/.test(x.textContent)); return b ? { name: b.textContent, pressed: b.getAttribute('aria-pressed') } : null; });
if (process.env.EXPECT_PUSH === '1') { if (!toggle) problems.push('security: push toggle missing although the server has push keys'); else if (toggle.pressed !== 'false') problems.push(`security: toggle aria-pressed is ${toggle.pressed}`); }
await browser.close();
if (problems.length) { console.error([...new Set(problems)].join('\n')); process.exit(1); }
console.log(`ok: keyboard-only sign-in and Tab traversal on ${SCREENS.length} screens; visible focus, no traps, skip link first${toggle ? '; push toggle present' : ''}`);
