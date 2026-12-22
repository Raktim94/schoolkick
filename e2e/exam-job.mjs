// One whole job from the screens, on a phone and a desktop: a teacher creates a test, types the marks and submits it; the administrator
// approves, releases and issues report cards for the class; the parent sees the card.
// Seeds one school through the API (synthetic data). Needs the app running (BASE) and Chrome (CHROME). Run: node e2e/exam-job.mjs
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const PW = 'demo-password-123';
const ip = () => `10.9.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const problems = [];

for (const width of [375, 1440]) {
  const run = `${width}${Date.now().toString(36)}`, email = (n) => `${n}.${run}@demo.example`;
  let cookie = '';
  const api = async (method, path, body) => {
    const r = await fetch(BASE + '/api/v1' + path, { method, headers: { 'x-requested-with': 'schoolkick', 'x-forwarded-for': ip(), ...(cookie && { cookie }), ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const data = await r.json().catch(() => null);
    assert.ok(r.ok, `${method} ${path} -> ${r.status} ${JSON.stringify(data)}`);
    return data;
  };
  await api('POST', '/tenants', { institution: 'Exam School (synthetic data)', name: 'Dana Demo', email: email('owner'), password: PW, timezone: 'Asia/Kolkata' });
  const teacher = (await api('POST', '/users', { email: email('teacher'), name: 'Tara Teacher', password: PW, roles: ['teacher'] })).id;
  await api('POST', '/users', { email: email('mum'), name: 'Meera Parent', password: PW, roles: ['guardian'] });
  const year = (await api('POST', '/academic/years', { name: '2998-99', startsOn: '2998-04-01', endsOn: '2999-03-31' })).id;
  await api('POST', `/academic/years/${year}/status`, { status: 'active' });
  const cls = (await api('POST', '/classes', { name: 'Class 5' })).id;
  await api('POST', `/classes/${cls}/teachers`, { userId: teacher });
  const kid = (await api('POST', '/learners', { name: 'Asha Demo', externalId: 'E-1' })).id;
  await api('POST', `/classes/${cls}/enrollments`, { learnerId: kid });
  await api('POST', `/learners/${kid}/guardians`, { email: email('mum') });
  await api('POST', '/subjects', { name: 'Maths' });
  await api('POST', '/grading-schemes', { name: 'Standard', bands: [{ grade: 'A', min: 80 }, { grade: 'D', min: 0 }] });

  const signIn = async (who) => {
    const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
    await page.setViewport({ width, height: 800, isMobile: width < 600, hasTouch: width < 600 });
    await page.setExtraHTTPHeaders({ 'x-forwarded-for': ip() });
    page.on('pageerror', (e) => problems.push(`${width}: exception ${e.message}`));
    page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/') && !r.url().endsWith('/me')) problems.push(`${width}: ${r.status()} ${r.url().replace(BASE, '')}`); });
    await page.goto(BASE + '/app/', { waitUntil: 'networkidle2' });
    await page.type('input[name=email]', email(who)); await page.type('input[name=password]', PW); await page.click('form.auth-card button.btn');
    await page.waitForSelector('.shell'); await wait(400);
    return { page, ctx };
  };
  const open = async (page, path) => { await page.goto(BASE + path, { waitUntil: 'networkidle2' }); await page.waitForSelector('main h1'); await wait(500); };
  const text = (page) => page.evaluate(() => document.querySelector('main').innerText);
  const press = async (page, name, root = 'body') => {
    if (root === '.dlg') await page.waitForFunction(() => { const d = document.querySelector('.dlg'); return d && getComputedStyle(d).opacity === '1'; }, { timeout: 8000 });
    const h = await page.evaluateHandle((n, r) => [...document.querySelector(r).querySelectorAll('button, summary, a')].find((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === n && b.getClientRects().length), name, root);
    assert.ok(h.asElement(), `${width}: a "${name}" control`);
    await h.asElement().click(); await wait(900);
  };
  // Choose an option by its text in the select inside the label that starts with this word.
  const pick = async (page, label, option, form = 'main') => {
    const ok = await page.evaluate((l, o, f) => { const s = [...document.querySelectorAll(`${f} select`)].find((e) => e.closest('label')?.firstChild?.textContent.trim() === l && e.getClientRects().length); const x = s && [...s.options].find((v) => v.text.startsWith(o)); if (!x) return false; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, x.value); s.dispatchEvent(new Event('change', { bubbles: true })); return true; }, label, option, form);
    assert.ok(ok, `${width}: "${option}" under ${label}`); await wait(200);
  };

  const t = await signIn('teacher');
  await open(t.page, '/app/marks');
  await pick(t.page, 'Class', 'Class 5'); await pick(t.page, 'Subject', 'Maths'); await pick(t.page, 'Grading', 'Standard');
  await t.page.type('input[name=name]', 'Unit test 1');
  await press(t.page, 'Create');
  await press(t.page, 'Enter marks');
  await t.page.waitForSelector('main table input'); await t.page.type('main table input', '91'); await t.page.keyboard.press('Tab');
  await t.page.waitForFunction(() => /All changes saved/.test(document.body.innerText), { timeout: 10000 });
  await press(t.page, 'Submit for approval');
  assert.match(await text(t.page), /submitted/i, `${width}: submitted`);
  await t.ctx.close();

  const o = await signIn('owner');
  await open(o.page, '/app/marks');
  await press(o.page, 'Open');
  await press(o.page, 'Approve');
  await press(o.page, 'Release to families');
  await press(o.page, 'Release to families', '.dlg');
  await open(o.page, '/app/report-cards');
  await press(o.page, 'Issue for a whole class');
  await pick(o.page, 'Class', 'Class 5', 'details');
  await pick(o.page, 'Year', '2998-99', 'details');
  await press(o.page, 'Issue for the class');
  assert.match(await text(o.page), /1 issued/, `${width}: a card was issued`);
  await o.ctx.close();

  const m = await signIn('mum');
  await open(m.page, '/app/report-cards');
  const seen = await text(m.page);
  assert.match(seen, /Maths/, `${width}: the parent sees the subject`);
  assert.match(seen, /91/, `${width}: and the marks`);
  await m.ctx.close();
}
await browser.close();
assert.deepEqual(problems, [], 'no exceptions or failed requests');
console.log('PASS exam job: test created, marked, approved, released, report card seen by the parent at 375 and 1440');
