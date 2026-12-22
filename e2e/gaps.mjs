// New screens in a real browser: India records, a student's identifiers and progress card, help, confirm dialog, column mapping, fee slips,
// phone messages. Fails on any console error (the CSP is strict), sideways scroll, or serious accessibility violation.
// Needs the app running (BASE) and Chrome (CHROME). Synthetic data. Run: node e2e/gaps.mjs
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const SHOTS = process.env.SHOTS;
const PW = 'demo-password-123', run = Date.now().toString(36), owner = `gaps.${run}@demo.example`;
let cookie = '';
const api = async (method, path, body, type = 'application/json') => {
  const r = await fetch(BASE + '/api/v1' + path, { method, headers: { 'x-requested-with': 'schoolkick', 'x-forwarded-for': `10.4.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}`, ...(cookie && { cookie }), ...(body !== undefined && { 'content-type': type }) }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const data = await r.json().catch(() => null);
  assert.ok(r.ok, `${method} ${path} -> ${r.status} ${JSON.stringify(data)}`);
  return data;
};
await api('POST', '/tenants', { institution: 'Gaps Demo School (synthetic data)', name: 'Dana Demo', email: owner, password: PW, timezone: 'Asia/Kolkata' });
const learner = (await api('POST', '/learners', { name: 'Asha Rao', externalId: 'S-1' })).id;
await api('POST', '/users', { name: 'Meera Rao', email: `m.${run}@demo.example`, password: PW, roles: ['guardian'] });
await api('POST', `/learners/${learner}/guardians`, { email: `m.${run}@demo.example` });
await api('PUT', `/learners/${learner}/profile`, { address: 'First street' });
await api('PUT', `/learners/${learner}/profile`, { address: 'Second street' });
const batch = await api('POST', '/imports/preview?kind=fees', 'Admission No,Amount,Due Date\nS-1,1500,31/03/2027\n', 'text/csv');
await api('POST', `/imports/${batch.batchId}/apply`);

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const problems = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (const [width, scheme] of [[375, 'light'], [1440, 'dark']]) {
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
  await page.setViewport({ width, height: 800, isMobile: width < 600, hasTouch: width < 600 });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.3.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}` });
  page.on('pageerror', (e) => problems.push(`${width}: exception ${e.message}`));
  // The one expected refusal: the importer answers 400 with the column list when it cannot read a header.
  page.on('console', (m) => { if (m.type() === 'error' && !(page.url().endsWith('/imports') && /status of 400/.test(m.text()))) problems.push(`${width} ${page.url()}: ${m.text()}`); });
  const text = () => page.evaluate(() => document.querySelector('main')?.innerText ?? '');
  const click = (re, root = 'main') => page.evaluate((src, root) => [...document.querySelectorAll(`${root} button, ${root} summary, ${root} a`)].find((b) => new RegExp(src).test(b.innerText.trim())).click(), re, root);
  const open = async (path) => { await page.goto(BASE + '/app' + path, { waitUntil: 'networkidle2' }); await wait(500); };
  const check = async (name) => {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 1) problems.push(`${width} ${name}: page scrolls sideways by ${wide}px`);
    await page.evaluate(axe);
    const bad = await page.evaluate(async () => (await window.axe.run()).violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}: ${v.nodes[0].target}`));
    for (const b of bad) problems.push(`${width} ${name}: axe ${b}`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true });
  };
  await open('/');
  await page.type('input[name=email]', owner); await page.type('input[name=password]', PW); await page.click('form.auth-card button.btn');
  await page.waitForSelector('.shell'); await wait(500);

  await open('/india');
  assert.match(await text(), /India records[\s\S]*Asha Rao/);
  await check('india');

  await click('^Help$'); await wait(400);
  assert.match(await page.evaluate(() => document.querySelector('[role=dialog]')?.innerText ?? ''), /UDISE/, `${width}: help for this screen`);
  await check('help');
  await page.keyboard.press('Escape'); await wait(400);
  assert.equal(await page.$('[role=dialog]'), null, `${width}: Escape closes help`);

  await open(`/learners/${learner}`);
  await click('^PEN and APAAR ID'); await click('^Profile history$'); await wait(900);
  assert.match(await text(), /APAAR consent/);
  assert.match(await text(), /Address: First street/);
  await check('learner');
  await click('^Restore$'); await wait(400);
  assert.ok(await page.$('[role=dialog], [role=alertdialog]'), `${width}: restoring asks first, in the app's own dialog`);
  await check('confirm');
  await page.keyboard.press('Escape'); await wait(400);
  assert.equal(await page.$('[role=dialog], [role=alertdialog]'), null);

  await open(`/learners/${learner}/progress`);
  await page.type('input[name=period]', `Term ${width}`);
  await page.type('fieldset input', 'Mathematics');
  await page.select('fieldset .row select', 'proficient');
  await click('^Save card$'); await wait(1000);
  assert.match(await text(), /Saved/);
  await check('progress-editor');
  const cardId = (await api('GET', `/learners/${learner}/progress-cards`)).cards.find((c) => c.period === `Term ${width}`).id;
  await open(`/progress-cards/${cardId}`);
  assert.match(await text(), /Mathematics[\s\S]*Proficient/);
  await check('progress-paper');

  await open('/fee-slips');
  assert.match(await text(), /Asha Rao[\s\S]*1,500/);
  await check('fee-slips');

  await open('/imports');
  await page.type('textarea', 'Ward,Sec\nBen,6A\n'); await click('^Check$'); await wait(900);
  assert.match(await text(), /Which column is which\?/);
  const selects = await page.$$('fieldset select');
  await selects[0].select('Ward'); await selects[2].select('Sec'); await click('^Check$', 'fieldset'); await wait(900);
  assert.match(await text(), /1 row looks good/);
  await check('import-mapping');

  await open('/people');
  await click('^Phone messages$'); await wait(300);
  await page.evaluate(() => { const s = document.querySelector('.quick-add select'); s.value = [...s.options].find((o) => o.text === 'Meera Rao').value; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForSelector('select[name=channel]');
  await page.select('select[name=channel]', 'sms');
  await page.$eval('input[name=phone]', (i) => { i.value = '+919800000000'; });
  await page.$eval('input[name=note]', (i) => { i.value = 'Signed form'; });
  await click('^Save$', '.quick-add'); await wait(900);
  assert.match(await text(), /Saved/);
  await check('phone');
  await ctx.close();
}
await browser.close();
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log('gaps e2e ok');
