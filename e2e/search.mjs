// Record search in the command palette: reachable by Ctrl/Cmd+K on a desktop and by the visible search button on a phone, debounced so a
// burst of typing makes one request, keyboard navigable, shows which field matched, never shows a phone number, and respects the role.
// Seeds one school through the API (synthetic data). Needs the app running (BASE) and Chrome (CHROME). Run: node e2e/search.mjs
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const PW = 'demo-password-123', run = Date.now().toString(36), email = (n) => `${n}.${run}@demo.example`;
let cookie = '';
const api = async (method, path, body) => {
  const r = await fetch(BASE + '/api/v1' + path, { method, headers: { 'x-requested-with': 'schoolkick', 'x-forwarded-for': `10.2.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}`, ...(cookie && { cookie }), ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const data = await r.json().catch(() => null);
  assert.ok(r.ok, `${method} ${path} -> ${r.status} ${JSON.stringify(data)}`);
  return data;
};
await api('POST', '/tenants', { institution: 'Search Demo School (synthetic data)', name: 'Dana Demo', email: email('owner'), password: PW, timezone: 'Asia/Kolkata' });
for (const [n, role] of [['teacher', 'teacher'], ['guardian', 'guardian']]) await api('POST', '/users', { email: email(n), name: n[0].toUpperCase() + n.slice(1) + ' Demo', password: PW, roles: [role] });
const users = (await api('GET', '/users')).users, uid = (n) => users.find((u) => u.email === email(n)).id;
const c1 = (await api('POST', '/classes', { name: 'Class 5A' })).id, c2 = (await api('POST', '/classes', { name: 'Class 9Z' })).id;
await api('POST', `/classes/${c1}/teachers`, { userId: uid('teacher') });
const asha = (await api('POST', '/learners', { name: 'Asha Rao', externalId: `ADM-${run}-1` })).id, zed = (await api('POST', '/learners', { name: 'Zed Khan', externalId: `ADM-${run}-2` })).id;
await api('POST', `/classes/${c1}/enrollments`, { learnerId: asha }); await api('POST', `/classes/${c2}/enrollments`, { learnerId: zed });
await api('POST', `/learners/${asha}/guardians`, { email: email('guardian') });
await api('POST', `/learners/${asha}/emergency-contacts`, { name: 'Uncle Rao', relationship: 'uncle', phone: '+91 98765-43210', retainUntil: '2999-01-01' });

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const problems = [];
async function session(role, width, fn) {
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
  await page.setViewport({ width, height: 800, isMobile: width < 600, hasTouch: width < 600 });
  const searches = []; page.on('request', (r) => { if (r.url().includes('/api/v1/search')) searches.push(r.url()); });
  page.on('pageerror', (e) => problems.push(`${role}/${width}: exception ${e.message}`));
  await page.goto(BASE + '/app/', { waitUntil: 'networkidle2' });
  await page.type('input[name=email]', email(role)); await page.type('input[name=password]', PW); await page.click('form.auth-card button.btn');
  await page.waitForSelector('.shell'); await new Promise((r) => setTimeout(r, 600));
  try { await fn(page, searches); } finally { await ctx.close(); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dialogText = (page) => page.evaluate(() => document.querySelector('[role=dialog]')?.innerText ?? '');
const results = async (page, needle) => { await page.waitForFunction((n) => (document.querySelector('[role=dialog]')?.innerText ?? '').includes(n), { timeout: 6000 }, needle).catch(() => {}); return dialogText(page); };

// Desktop owner: Ctrl+K, a burst of typing is one request, keyboard to the learner, the matched field is shown.
await session('owner', 1440, async (page, searches) => {
  await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control');
  await page.waitForSelector('[role=dialog] input');
  await page.keyboard.type('asha', { delay: 30 });
  const t = await results(page, 'Asha Rao');
  assert.ok(/Learners/.test(t), `a Learners group is shown: ${t.slice(0, 120)}`); assert.ok(/Name/.test(t), 'the matched field is shown');
  assert.ok(searches.length <= 2, `typing a word made ${searches.length} requests; it should be debounced to one`);
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await wait(800);
  assert.equal(new URL(page.url()).pathname, `/app/learners/${asha}`, 'Enter opens the learner');
  // phone and admission number; the number itself is never shown
  await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control'); await page.waitForSelector('[role=dialog] input');
  await page.keyboard.type('98765 43210', { delay: 20 });
  const p = await results(page, 'Asha Rao');
  assert.ok(/Emergency contact phone/.test(p), `the phone match is labelled: ${p.slice(0, 160)}`); assert.ok(!p.includes('43210'), 'the phone number is not echoed');
  // Escape clears the text first (the usual combobox behaviour) and closes on the next press; it never leaves a person stuck.
  for (let i = 0; i < 2 && await page.evaluate(() => !!document.querySelector('[role=dialog]')); i++) { await page.keyboard.press('Escape'); await wait(300); }
  assert.equal(await page.evaluate(() => !!document.querySelector('[role=dialog]')), false, 'Escape closes it');
  // pages are still found
  await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control'); await page.waitForSelector('[role=dialog] input');
  await page.keyboard.type('timetable', { delay: 10 }); const pg = await results(page, 'Timetable'); assert.ok(/Pages/.test(pg) && /Timetable/.test(pg), 'pages still match');
  // nothing found says what to try
  await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.type('qqqzzz', { delay: 10 });
  assert.match(await results(page, 'Nothing found'), /admission number/);
});

// Phone teacher: the visible search button opens it; only the own class's learners can be found.
await session('teacher', 375, async (page) => {
  await page.click('button.icon-btn[aria-label]'); await page.waitForSelector('[role=dialog] input');
  await page.keyboard.type('asha', { delay: 20 });
  assert.ok(/Asha Rao/.test(await results(page, 'Asha Rao')), 'a teacher finds the learner in their own class');
  await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.type('zed', { delay: 20 });
  const t = await results(page, 'Nothing found'); assert.ok(!/Zed Khan/.test(t), 'a teacher cannot find another class’s learner');
});

// Parent: own child only.
await session('guardian', 375, async (page) => {
  await page.click('button.icon-btn[aria-label]'); await page.waitForSelector('[role=dialog] input');
  await page.keyboard.type('rao', { delay: 20 }); assert.ok(/Asha Rao/.test(await results(page, 'Asha Rao')));
  await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.type('khan', { delay: 20 });
  assert.ok(!/Zed Khan/.test(await results(page, 'Nothing found')), 'a parent cannot find another family’s child');
});

await browser.close();
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log('search e2e ok');
