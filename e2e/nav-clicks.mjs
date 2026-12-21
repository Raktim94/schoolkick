// Every role's menu is short (seven entries at most; the phone tab bar shows four plus More) and every common task is reachable from
// the home screen in two clicks or fewer. Each task below is a list of link texts to click, starting from home; the last click must land
// on the screen named. Old bookmarked URLs must still open their screens.
// Needs the app running (BASE) and Chrome (CHROME). Synthetic data only. Run: node e2e/nav-clicks.mjs
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const PW = 'demo-password-123', run = Date.now().toString(36), email = (n) => `${n}.${run}@demo.example`;
let cookie = '';
const api = async (method, path, body) => {
  const r = await fetch(BASE + '/api/v1' + path, { method, headers: { 'x-requested-with': 'schoolkick', 'x-forwarded-for': `10.5.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}`, ...(cookie && { cookie }), ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const data = await r.json().catch(() => null);
  assert.ok(r.ok, `${method} ${path} -> ${r.status} ${JSON.stringify(data)}`);
  return data;
};
await api('POST', '/tenants', { institution: 'Click Count School (synthetic data)', name: 'Dana Demo', email: email('owner'), password: PW, timezone: 'Asia/Kolkata' });
for (const [n, role] of [['registrar', 'registrar'], ['teacher', 'teacher'], ['finance', 'finance'], ['guardian', 'guardian']]) await api('POST', '/users', { email: email(n), name: n[0].toUpperCase() + n.slice(1) + ' Demo', password: PW, roles: [role] });
const users = (await api('GET', '/users')).users, uid = (n) => users.find((u) => u.email === email(n)).id;
const cls = (await api('POST', '/classes', { name: 'Class 5A' })).id;
await api('POST', `/classes/${cls}/teachers`, { userId: uid('teacher') });
const kid = (await api('POST', '/learners', { name: 'Asha Demo', externalId: 'A' })).id;
await api('POST', `/classes/${cls}/enrollments`, { learnerId: kid });
await api('POST', `/learners/${kid}/guardians`, { email: email('guardian') });
await api('POST', '/fees/invoices', { learnerId: kid, description: 'Fee', kind: 'tuition', amountMinor: 5000, dueDate: '2999-01-01' });

// [task, clicks (link texts), the heading the last click must land on]
const TASKS = {
  owner: [
    ['Add a student', ['Students'], 'Learners'], ['Review admissions', ['Admissions'], 'Admissions'],
    ['Take attendance (class list)', ['Teaching', 'Classes'], 'Classes'], ['Build the timetable', ['Teaching', 'Timetable'], 'Timetable'],
    ['Enter or release marks', ['Teaching', 'Marks'], 'Marks'], ['Issue report cards', ['Teaching', 'Report cards'], 'Report cards'], ['Set up the year', ['Teaching', 'Years'], 'Academic years'],
    ['Issue invoices', ['Money', 'Fee plans'], 'Fee plans'], ['Record a payment', ['Money', 'Fees'], 'Fees'], ['Reconcile payments', ['Money', 'Reconcile'], 'Reconciliation'], ['Decide a refund', ['Money', 'Refunds'], 'Refunds'],
    ['Write a notice', ['Communicate', 'Notices'], 'Notices'], ['Answer parents', ['Communicate', 'Conversations'], 'Conversations'],
    ['Import from a spreadsheet', ['Admin', 'Import centre'], 'Import centre'], ['Add a teacher', ['Admin', 'People'], 'People'], ['Run a report', ['Admin', 'Reports'], 'Reports'], ['Open the playbooks', ['Admin', 'Playbooks'], 'Playbooks'],
    ['Find any module', ['Admin', 'All modules'], 'Modules'],
  ],
  registrar: [['Add a student', ['Students'], 'Learners'], ['Review admissions', ['Admissions'], 'Admissions'], ['Take attendance (class list)', ['Teaching', 'Classes'], 'Classes'], ['Write a notice', ['Communicate', 'Notices'], 'Notices'], ['Run a report', ['Admin', 'Reports'], 'Reports']],
  teacher: [
    ['Take attendance', ['Take attendance'], 'Class 5A'], ['Enter marks', ['Marks'], 'Marks'], ['See the timetable', ['Timetable'], 'Timetable'], ['Set homework', ['Homework'], 'Homework'], ['Write a notice', ['Notices'], 'Notices'],
    ['Read parents’ messages', ['Modules', 'Conversations'], 'Conversations'], ['Ask for leave', ['Modules', 'Leave'], 'Leave'],
  ],
  finance: [['Record a payment', ['Fees'], 'Fees'], ['Reconcile payments', ['Reconcile'], 'Reconciliation'], ['Issue invoices', ['Fee plans'], 'Fee plans'], ['Decide a refund', ['Refunds'], 'Refunds'], ['Run a report', ['Modules', 'Reports'], 'Reports'], ['Open the playbooks', ['Playbooks'], 'Playbooks']],
  guardian: [['Pay fees', ['Fees'], 'Fees'], ['Read the report card', ['Report cards'], 'Report cards'], ['See homework', ['Homework'], 'Homework'], ['Read notices', ['Notices'], 'Notices'], ['Register for an exam', ['Modules', 'Exams'], 'Exams'], ['Message a teacher', ['Modules', 'Conversations'], 'Conversations'], ['Show the gate code', ['Modules', 'Gate'], 'School gate']],
};
// Bookmarks that existed before the menu was regrouped must keep working.
const OLD_URLS = { owner: ['/fees', '/fee-plans', '/classes', '/marks', '/notices', '/people', '/reports', '/imports', '/transport', '/audit', '/years', '/timetable', '/playbooks', '/setup'], teacher: ['/college', '/leave', '/events', '/talk'], guardian: ['/exams', '/gate', '/events', '/talk'], finance: ['/reports', '/payroll', '/leave', '/messages'] };

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const problems = [];
const MENU_MAX = 7;
const clickByText = (page, text) => page.evaluate((text) => {
  const links = [...document.querySelectorAll('aside.side nav a, main a')];
  const a = links.find((x) => x.innerText.trim() === text || x.querySelector('b')?.innerText.trim() === text) ?? links.find((x) => x.innerText.includes(text));
  if (!a) return false; a.click(); return true;
}, text);
for (const [role, tasks] of Object.entries(TASKS)) {
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(BASE + '/app/', { waitUntil: 'networkidle2' });
  await page.type('input[name=email]', email(role)); await page.type('input[name=password]', PW); await page.click('form.auth-card button.btn');
  await page.waitForSelector('.shell'); await new Promise((r) => setTimeout(r, 700));
  const menu = await page.$$eval('aside.side nav a', (a) => a.map((x) => x.innerText.trim()));
  if (menu.length > MENU_MAX) problems.push(`${role}: the menu has ${menu.length} entries (${menu.join(', ')}); the limit is ${MENU_MAX}`);
  const tabs = await page.$$eval('nav.tabbar > ul > li', (l) => l.length);
  if (tabs > 5) problems.push(`${role}: the phone tab bar has ${tabs} items; four plus More is the limit`);
  for (const [task, clicks, heading] of tasks) {
    await page.goto(BASE + '/app/', { waitUntil: 'networkidle2' }); await new Promise((r) => setTimeout(r, 500));
    let n = 0, ok = true;
    for (const text of clicks) {
      if (!(await clickByText(page, text))) { problems.push(`${role}: "${task}": no link called "${text}" after ${n} click(s)`); ok = false; break; }
      n++; await new Promise((r) => setTimeout(r, 600));
    }
    if (!ok) continue;
    const h1 = await page.$eval('main h1', (e) => e.innerText).catch(() => '');
    if (n > 2) problems.push(`${role}: "${task}" takes ${n} clicks`);
    if (!h1.includes(heading)) problems.push(`${role}: "${task}" landed on "${h1}", expected "${heading}"`);
  }
  for (const url of OLD_URLS[role] ?? []) {
    await page.goto(BASE + '/app' + url, { waitUntil: 'networkidle2' }); await new Promise((r) => setTimeout(r, 400));
    const t = await page.$eval('main', (m) => m.innerText).catch(() => '');
    if (/This page does not exist/.test(t) || !t.trim()) problems.push(`${role}: the old address ${url} no longer opens its screen`);
  }
  // Phone: four most used entries plus More.
  await page.setViewport({ width: 375, height: 800, isMobile: true, hasTouch: true });
  await page.goto(BASE + '/app/', { waitUntil: 'networkidle2' }); await new Promise((r) => setTimeout(r, 500));
  const bar = await page.$$eval('nav.tabbar > ul > li', (l) => l.map((x) => x.innerText.trim().split('\n')[0]));
  if (menu.length > 4 && !(bar.length === 5 && /More/.test(bar[4]))) problems.push(`${role}: the phone tab bar should be four entries plus More, got: ${bar.join(' | ')}`);
  await ctx.close();
  console.log(`checked ${role}: menu = ${menu.join(', ')}`);
}
await browser.close();
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log('navigation e2e ok');
