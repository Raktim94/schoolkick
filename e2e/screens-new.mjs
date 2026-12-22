// The newer screens as the people who use them besides the owner: a parent reads a published progress card and prints a notice, the office
// keeps staff history, a teacher drafts a card, anyone sets compact layout and their own phone number, and the screens work in Arabic.
// Fails on any console error, sideways scroll or serious accessibility violation. Needs the app running (BASE) and Chrome (CHROME).
// Synthetic data. Run: node e2e/screens-new.mjs
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const SHOTS = process.env.SHOTS;
const PW = 'demo-password-123', run = Date.now().toString(36), email = (n) => `${n}.${run}@demo.example`;
let cookie = '';
const api = async (method, path, body, type = 'application/json') => {
  const r = await fetch(BASE + '/api/v1' + path, { method, headers: { 'x-requested-with': 'schoolkick', 'x-forwarded-for': `10.5.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}`, ...(cookie && { cookie }), ...(body !== undefined && { 'content-type': type }) }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const data = await r.json().catch(() => null);
  assert.ok(r.ok, `${method} ${path} -> ${r.status} ${JSON.stringify(data)}`);
  return data;
};
await api('POST', '/tenants', { institution: 'Screens Demo School (synthetic data)', name: 'Dana Demo', email: email('owner'), password: PW, timezone: 'Asia/Kolkata' });
for (const [role, name] of [['registrar', 'Reena Registrar'], ['teacher', 'Tara Teacher'], ['guardian', 'Gita Guardian']])
  await api('POST', '/users', { email: email(role), name, password: PW, roles: [role] });
const users = (await api('GET', '/users')).users, uid = (n) => users.find((u) => u.email === email(n)).id;
const classId = (await api('POST', '/classes', { name: 'Class 6A' })).id;
await api('POST', `/classes/${classId}/teachers`, { userId: uid('teacher') });
const learner = (await api('POST', '/learners', { name: 'Asha Rao', externalId: 'S-1' })).id;
await api('POST', `/classes/${classId}/enrollments`, { learnerId: learner });
await api('POST', `/learners/${learner}/guardians`, { email: email('guardian') });
await api('PUT', `/staff/${uid('teacher')}/profile`, { designation: 'Teacher', phone: '9000000001' });
await api('PUT', `/staff/${uid('teacher')}/profile`, { designation: 'Senior teacher', phone: '9000000002' });
const card = (await api('PUT', `/learners/${learner}/progress-cards`, { period: 'Term 1', stage: 'middle', aboutMe: 'I like maps', ambition: '', parentNote: '', areas: [{ area: 'Mathematics', levels: { awareness: 'proficient' } }] })).id;
await api('POST', `/progress-cards/${card}/publish`);
const notice = (await api('POST', '/announcements', { title: 'Sports day', body: 'Bring a water bottle.', audience: { kind: 'all' } })).id;
await api('POST', `/announcements/${notice}/publish`);

const subjectId = (await api('POST', '/subjects', { name: 'Maths' })).id;
const schemeId = (await api('POST', '/grading-schemes', { name: 'Standard', bands: [{ min: 0, grade: 'F' }, { min: 40, grade: 'C' }] })).id;
const sheet = (await api('POST', '/assessments', { classId, subjectId, schemeId, name: 'Slow network test', maxMarks: 50, weight: 100 })).id;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const problems = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function session(role, width, scheme, lang, fn) {
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage(), at = `${role} ${width} ${lang}`;
  await page.setViewport({ width, height: 800, isMobile: width < 600, hasTouch: width < 600 });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.6.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}` });
  await page.evaluateOnNewDocument((l) => localStorage.setItem('sk.lang', l), lang);
  page.on('pageerror', (e) => problems.push(`${at}: exception ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`${at} ${page.url()}: ${m.text()}`); });
  const h = {
    text: () => page.evaluate(() => document.querySelector('main')?.innerText ?? ''),
    open: async (path) => { await page.goto(BASE + '/app' + path, { waitUntil: 'networkidle2' }); await wait(600); },
    click: async (re, root = 'main') => { await page.evaluate((src, root) => [...document.querySelectorAll(`${root} button, ${root} summary, ${root} a`)].find((b) => new RegExp(src).test(b.innerText.trim())).click(), re, root); await wait(700); },
    check: async (name) => {
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (wide > 1) problems.push(`${at} ${name}: page scrolls sideways by ${wide}px`);
      await page.evaluate(axe);
      const bad = await page.evaluate(async () => (await window.axe.run()).violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}: ${v.nodes[0].target}`));
      for (const b of bad) problems.push(`${at} ${name}: axe ${b}`);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${role}-${width}-${lang}.png`, fullPage: true });
    },
  };
  await h.open('/');
  await page.type('input[name=email]', email(role)); await page.type('input[name=password]', PW); await page.click('form.auth-card button.btn');
  await page.waitForSelector('.shell'); await wait(1500);
  try { await fn(page, h); } catch (e) { problems.push(`${at}: ${e.message.slice(0, 400)}`); }
  await ctx.close();
}

await session('guardian', 375, 'light', 'en', async (page, h) => {
  await h.open('/report-cards');
  await h.click('^Asha Rao, Term 1$');
  assert.match(await h.text(), /I like maps[\s\S]*Mathematics[\s\S]*Proficient/);
  await h.check('family-progress-card');
  await h.open('/notices');
  await h.click('^Print$');
  assert.match(await h.text(), /Sports day[\s\S]*water bottle/);
  await page.emulateMediaType('print');
  const chrome = await page.evaluate(() => ['.side', '.tabbar', '.mtop', '.help-btn', 'main .page-actions'].filter((s) => { const e = document.querySelector(s); return e && e.getClientRects().length; }));
  assert.deepEqual(chrome, [], 'only the notice itself is printed');
  await page.emulateMediaType('screen');
  await h.check('notice-print');
});

for (const [width, scheme] of [[375, 'dark'], [1440, 'light']]) await session('registrar', width, scheme, 'en', async (page, h) => {
  await h.open('/staff');
  await h.click('^Tara Teacher'); await h.click('^Profile history$', 'main details[open]');
  assert.match(await h.text(), /Phone: 9000000001 · Designation: Teacher/);
  await h.check('staff-history');
  await h.open('/india');
  assert.match(await h.text(), /Asha Rao/);
  await h.check('india');
  await h.open(`/learners/${learner}/progress`);
  assert.match(await h.text(), /Term 1 \(published\)/);
  await h.check('progress');
  await h.open('/people');
  await h.click('^Phone messages$');
  await h.check('phone-messages');
  await h.open('/fee-slips');
  await h.check('fee-slips');
});

await session('teacher', 768, 'light', 'en', async (page, h) => {
  await h.open(`/learners/${learner}/progress`);
  await page.type('input[name=period]', 'Term 2');
  await page.type('fieldset input', 'Science');
  await h.click('^Save card$');
  assert.match(await h.text(), /Saved\. Families see it only after you publish/);
  // The saved card stays open, and publishing is the office's job.
  assert.equal(await page.$eval('main select', (s) => s.options[s.selectedIndex].text), 'Term 2 (draft)');
  assert.doesNotMatch(await h.text(), /Publish to family/);
  await h.check('teacher-progress');
});

await session('teacher', 1440, 'dark', 'en', async (page, h) => {
  const size = () => page.$eval('html', (e) => parseFloat(getComputedStyle(e).fontSize));
  const before = await size();
  await page.click('aside.side input[type=checkbox]'); await wait(300);
  assert.ok((await size()) < before, 'compact layout makes text and spacing smaller');
  await h.check('compact');
  await page.reload({ waitUntil: 'networkidle2' }); await wait(1200);
  assert.ok((await size()) < before, 'and is remembered');
  await h.open('/security');
  await page.waitForSelector('select[name=channel]');
  await page.select('select[name=channel]', 'whatsapp');
  await page.type('input[name=phone]', '+919800000001');
  await page.$eval('select[name=channel]', (s) => s.form.querySelector('button').click()); await wait(900);
  assert.match(await h.text(), /Saved/);
  await h.check('security-phone');
  await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control'); await wait(700);
  assert.ok(await page.$('[role=dialog]'), 'Ctrl K opens search');
  await page.keyboard.press('Escape'); await wait(400);
  assert.ok(await page.$('aside.side [role=radiogroup], aside.side [role=group]'), 'the theme switch loaded');
});

for (const lang of ['ar', 'hi']) await session('registrar', 375, 'light', lang, async (page, h) => {
  for (const [name, path] of [['india', '/india'], ['progress', `/learners/${learner}/progress`], ['fee-slips', '/fee-slips'], ['report-cards', '/report-cards']]) {
    await h.open(path); await h.check(name);
  }
  await h.open('/india');
  assert.equal(await page.$eval('html', (e) => e.dir), lang === 'ar' ? 'rtl' : 'ltr');
  assert.doesNotMatch(await h.text(), /student records are complete/, 'the screen is translated');
  await h.click(lang === 'ar' ? '^مساعدة$' : '^.{1,12}$', 'main .help-row');
  assert.doesNotMatch(await page.$eval('[role=dialog]', (d) => d.innerText), /Record the school UDISE code/, 'help is translated too');
});

await session('registrar', 1440, 'light', 'en', async (page, h) => {
  await h.open('/staff');
  const duty = 'form.row';
  await page.select(`${duty} select[name=user]`, uid('teacher'));
  for (const [n, v] of [['from', '08:00'], ['to', '09:00'], ['duty', 'Main gate']]) await page.$eval(`${duty} input[name=${n}]`, (i, value) => { i.value = value; }, v);
  await page.$eval(`${duty} button`, (b) => { b.click(); b.click(); }); await wait(1200);
  const day = await page.$eval('main input[type=date]', (i) => i.value);
  assert.equal((await api('GET', `/duty-roster?from=${day}&to=${day}`)).duties.length, 1, 'a double click records one duty');
});

// On a slow connection a saved mark must not blank out while the sheet is being read again.
await session('teacher', 375, 'light', 'en', async (page, h) => {
  await h.open(`/marks/${sheet}`);
  await page.waitForSelector('input[data-marks]');
  let saved = false, held = 0;
  await page.setRequestInterception(true);
  page.on('request', (r) => {
    if (r.method() === 'PUT') saved = true;
    if (saved && r.method() === 'GET' && r.url().includes(`/assessments/${sheet}`)) { held++; setTimeout(() => r.continue(), 2500); } else r.continue();
  });
  await page.click('input[data-marks]'); await page.keyboard.type('42');
  const values = new Set();
  for (let i = 0; i < 40; i++) { await wait(100); values.add(await page.$eval('input[data-marks]', (e) => e.value)); }
  assert.ok(held > 0, 'the sheet was read again after saving, slowly');
  assert.deepEqual([...values], ['42'], 'the typed mark stayed on screen the whole time');
});

await browser.close();
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log('new screens e2e ok');
