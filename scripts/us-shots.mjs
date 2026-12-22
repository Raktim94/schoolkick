// Retakes the website and README screenshots from the fictional US demo school (USD).
// Start the server on an empty database with: DEMO_SEED=1 DEMO_MODE=1 PAYMENTS_SANDBOX=1 PAYMENT_WEBHOOK_SECRET=x node server/src/main.ts
// Then: BASE=http://localhost:3860 CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node scripts/us-shots.mjs
// Writes PNGs to docs/screenshots/ and WebPs to web/public/s/ (convert step needs python3 with Pillow).
import puppeteer from 'puppeteer-core';
import { execFileSync } from 'node:child_process';
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from '../server/src/demo.ts';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const OUT = new URL('../docs/screenshots/', import.meta.url).pathname;
const [OWNER, TEACHER, FINANCE, PARENT] = DEMO_ACCOUNTS.map((a) => a.email);
const written = [];
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const problems = [];
const text = (p, t, ms = 10000) => p.waitForFunction((s) => document.body.innerText.includes(s), { timeout: ms }, t);
const clickText = (p, sel, t) => p.evaluate((sel, t) => { const e = [...document.querySelectorAll(sel)].find((x) => x.textContent.trim().startsWith(t)); if (!e) throw new Error(`no ${sel} starting ${t}`); e.click(); }, sel, t);
const settle = (ms = 350) => new Promise((r) => setTimeout(r, ms));

async function session(width, height, mail, fn) {
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/40[0-9]|status of/.test(m.text()) && problems.push(`console: ${m.text()}`));
  await page.goto(BASE + '/app/', { waitUntil: 'networkidle0' });
  await page.type('input[name=email]', mail); await page.type('input[name=password]', DEMO_PASSWORD);
  await page.click('form.auth-card button.btn');
  await page.waitForSelector('.shell main h1', { timeout: 15000 });
  const shot = async (name, full = false) => { await settle(); await page.screenshot({ path: `${OUT}${name}.png`, fullPage: full }); written.push(name); };
  try { await fn(page, shot); } finally { await ctx.close(); }
}
const go = async (p, path) => { await p.goto(BASE + '/app' + path, { waitUntil: 'networkidle0' }); await p.waitForSelector('.shell #main h1', { timeout: 10000 }); };

// The sign-in page itself, with the demo box.
{
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
  await page.setViewport({ width: 375, height: 812 });
  await page.goto(BASE + '/app/', { waitUntil: 'networkidle0' });
  await settle(); await page.screenshot({ path: OUT + 'sign-in-mobile.png', fullPage: true }); written.push('sign-in-mobile'); await ctx.close();
}

await session(1440, 900, OWNER, async (p, shot) => {
  await text(p, 'Class register');
  await shot('dashboard-desktop', true);
  const learnerHref = await p.evaluate(async () => { const r = await fetch('/api/v1/learners', { headers: { 'x-requested-with': 'schoolkick' } }); const d = await r.json(); return d.learners.find((l) => l.name === 'Olivia Carter').id; });
  await go(p, `/learners/${learnerHref}`); await text(p, 'Olivia Carter'); await shot('app-learner-desktop', true);
  const asm = await p.evaluate(async () => { const r = await fetch('/api/v1/assessments', { headers: { 'x-requested-with': 'schoolkick' } }); const d = await r.json(); return (d.assessments ?? d)[0].id; });
  await go(p, `/marks/${asm}`); await text(p, 'Olivia Carter'); await shot('app-marks-sheet-desktop');
  await go(p, '/transport'); await shot('app-transport-routes-desktop');
  await go(p, '/library'); await shot('app-library-desktop');
  await go(p, '/events'); await shot('app-events-desktop');
  await go(p, '/classes'); await text(p, 'Grade 6A'); await shot('classes-desktop');
  await go(p, '/audit'); await shot('audit-desktop');
  await go(p, '/learners'); await text(p, 'Add learners');
  await clickText(p, 'a.btn', 'Import CSV'); await text(p, 'Import centre'); await p.waitForSelector('.ibox textarea');
  await p.type('.ibox textarea', 'name,external_id,class,guardian_email\nJordan Reyes,MG-6A-300,Grade 6A,mrs.reyes@example.com\nX,MG-6A-301,,\n');
  await clickText(p, '.ibox .btn', 'Check'); await text(p, 'problem');
  await shot('import-check-desktop', true);
});

await session(375, 812, TEACHER, async (p, shot) => {
  await text(p, 'Take attendance');
  await p.click('.class-rows a.btn'); await text(p, 'Olivia Carter');
  await p.click('.toolbar .btn');
  await p.evaluate(() => [...document.querySelectorAll('.roster li:nth-child(2) label')].find((l) => l.textContent.trim() === 'Late').click());
  await shot('teacher-roster-mobile', true);
});

await session(375, 812, PARENT, async (p, shot) => {
  await text(p, 'Olivia Carter'); await shot('guardian-mobile', true);
  await clickText(p, 'nav a', 'Fees'); await text(p, 'Fall semester tuition'); await shot('fees-parent-mobile', true);
  await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Pay \$/.test(b.textContent.trim())).click()); await text(p, 'Test provider');
  await clickText(p, 'button', 'Report success'); await text(p, 'View receipt RCT-');
  await clickText(p, 'a', 'View receipt'); await text(p, 'Payment receipt'); await shot('receipt-mobile', true);
  await go(p, '/exams'); await text(p, 'Spring state-readiness practice test');
  await p.click('.subjects input[type=checkbox]'); await clickText(p, 'button.btn', 'Register and create the fee'); await text(p, 'Go to Fees to pay');
  await shot('exams-parent-mobile', true);
});

await session(1440, 900, FINANCE, async (p, shot) => {
  await clickText(p, 'nav a', 'Fees'); await text(p, 'INV-000001'); await shot('fees-staff-desktop', true);
  await clickText(p, 'button', 'Record payment');
  await p.waitForSelector('select[name=method]'); await p.select('select[name=method]', 'cheque'); await p.type('input[name=ref]', 'Check #4417');
  await shot('fees-record-payment-desktop', true);
});
await browser.close();
if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; }

// WebP copies for the website (the site serves /s/*.webp).
const py = `
import sys
from PIL import Image
for n in sys.argv[1:]:
    im = Image.open(f"${OUT}{n}.png").convert("RGB"); im.save(f"${new URL('../web/public/s/', import.meta.url).pathname}{n}.webp", "WEBP", quality=88, method=6); print(n, im.width, im.height)
`;
console.log(execFileSync('python3', ['-c', py, ...written], { encoding: 'utf8' }));
// The site also serves a few PNGs by name; keep them in step so no old (rupee) screen stays reachable.
import { copyFileSync, existsSync } from 'node:fs';
for (const n of written) { const dest = new URL(`../web/public/s/${n}.png`, import.meta.url); if (existsSync(dest)) copyFileSync(`${OUT}${n}.png`, dest); }
