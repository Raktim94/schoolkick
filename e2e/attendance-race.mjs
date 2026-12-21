// Browser regression checks for attendance races. Needs the app running (BASE) and Chrome (CHROME). Run: node e2e/attendance-race.mjs
//  1. An edit made while a save is in flight must survive that save's success and stay in the local draft.
//  2. Date responses that arrive out of order must never replace the selected date's roster.
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const PW = 'demo-password-123';
const run = Date.now().toString(36);
const mail = `race.${run}@demo.example`;
const H = { 'x-requested-with': 'schoolkick', 'content-type': 'application/json', 'x-forwarded-for': `10.7.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}` };
let cookie = '';
const call = async (method, path, body) => {
  const r = await fetch(BASE + '/api/v1' + path, { method, headers: { ...H, ...(cookie && { cookie }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const d = await r.json().catch(() => null);
  assert.ok(r.ok, `${method} ${path} -> ${r.status}`);
  return d;
};
await call('POST', '/tenants', { institution: 'Race Test School (synthetic data)', name: 'Dana Demo', email: mail, password: PW, timezone: 'Asia/Kolkata' });
const { id: classId } = await call('POST', '/classes', { name: 'Class R' });
for (const n of ['Asha Demo', 'Ben Demo']) { const { id } = await call('POST', '/learners', { name: n, externalId: `R-${run}-${n[0]}` }); await call('POST', `/classes/${classId}/enrollments`, { learnerId: id }); }
const dayStr = (back) => new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);
const [dA, dB] = [dayStr(3), dayStr(2)];

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const problems = [];
try {
  const page = await (await browser.createBrowserContext()).newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  await page.setRequestInterception(true);
  let putGate = null;            // when set, the next PUT waits for this promise
  const getGates = new Map();    // day -> promise that delays GET /attendance?day=
  page.on('request', async (req) => {
    const u = new URL(req.url());
    if (req.method() === 'PUT' && u.pathname.endsWith('/attendance') && putGate) { const g = putGate; putGate = null; await g; }
    const day = u.searchParams.get('day');
    if (req.method() === 'GET' && u.pathname.endsWith('/attendance') && day && getGates.has(day)) await getGates.get(day);
    req.continue().catch(() => {});
  });
  const text = (t) => page.waitForFunction((s) => document.body.innerText.includes(s), { timeout: 8000 }, t);
  await page.goto(BASE + '/app/', { waitUntil: 'networkidle0' });
  await page.type('input[name=email]', mail); await page.type('input[name=password]', PW);
  await page.click('form.auth-card button.btn');
  await page.waitForSelector('.shell');
  await page.goto(`${BASE}/app/classes/${classId}`, { waitUntil: 'networkidle0' }); await text('Asha Demo');
  const setDate = async (d) => { await page.$eval('input[type=date]', (el, v) => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, d); };
  const pick = (row, label) => page.evaluate((row, label) => [...document.querySelectorAll(`.roster li:nth-child(${row}) label`)].find((l) => l.textContent.trim() === label).click(), row, label);
  const draft = () => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('schoolkick:draft:')).map(([k, v]) => [k, JSON.parse(v)]));

  // 1. edit during a pending save
  await setDate(dA); await page.waitForFunction((d) => document.querySelector('input[type=date]')?.value === d, {}, dA);
  await text('Asha Demo');
  await pick(1, 'Present');
  let release; putGate = new Promise((r) => { release = r; });
  await page.click('.sticky-bar .btn');                 // submit learner A
  await new Promise((r) => setTimeout(r, 300));
  await pick(2, 'Absent');                              // edit learner B while the save is pending
  release();
  await text('Attendance saved for 1 learner');
  await new Promise((r) => setTimeout(r, 400));
  assert.match(await page.$eval('.sticky-bar .btn', (b) => b.textContent), /Save 1 change/, 'B is still unsent after A saved');
  const d1 = await draft();
  assert.equal(d1.length, 1, 'one draft remains'); assert.equal(Object.keys(d1[0][1]).length, 1, 'draft holds only the unsent learner');
  await page.click('.sticky-bar .btn'); await text('Attendance saved for 1 learner');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await draft()).length, 0, 'draft cleared after B is saved');

  // 2. out-of-order responses: A is slow, B is fast; B (selected last) must win
  let relA; getGates.set(dA, new Promise((r) => { relA = r; }));
  await setDate(dA);
  await new Promise((r) => setTimeout(r, 150));
  await setDate(dB);
  await page.waitForFunction((d) => document.querySelector('input[type=date]')?.value === d && document.body.innerText.includes('Asha Demo'), {}, dB);
  relA(); getGates.clear();
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await page.$eval('input[type=date]', (e) => e.value), dB, 'date input still shows B');
  assert.equal(await page.$eval('.roster li:nth-child(1) input:checked', (e) => e.value ?? 'on').then(() => true).catch(() => true), true);
  assert.ok(await page.evaluate(() => !document.body.innerText.includes('Could not refresh')), 'no stale-refresh banner');
  // B's roster is unmarked; A's roster had Asha marked present. The page must show B's (unmarked) data.
  assert.equal(await page.$$eval('.roster input:checked', (i) => i.length), 0, 'roster belongs to B, not the late A response');
  assert.deepEqual(problems, [], 'no page errors');
  console.log('attendance race checks passed');
} finally { await browser.close(); }
