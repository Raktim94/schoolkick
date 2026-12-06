// Takes attendance while the browser is offline, reloads, reconnects, and checks the marks arrive exactly once.
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const BASE = process.env.BASE ?? 'http://localhost:3847', CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const PW = 'demo-password-123', run = Date.now().toString(36), mail = `off.${run}@demo.example`;
let cookie = '';
const api = async (method, path, body) => {
  const r = await fetch(BASE + '/api/v1' + path, { method, headers: { 'x-requested-with': 'schoolkick', ...(cookie && { cookie }), 'x-forwarded-for': `10.9.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}`, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
  assert.ok(r.ok, `${method} ${path} -> ${r.status} ${await r.clone().text()}`);
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return r.json().catch(() => null);
};
await api('POST', '/tenants', { institution: 'Offline Demo School (synthetic data)', name: 'Dana Demo', email: mail, password: PW, timezone: 'Asia/Kolkata' });
const yr = await api('POST', '/academic/years', { name: '2026-27', startsOn: '2026-04-01', endsOn: '2027-03-31' });
await api('POST', `/academic/years/${yr.id}/status`, { status: 'active' });
const cls = await api('POST', '/classes', { name: 'Class 5A' });
await api('POST', `/classes/${cls.id}/year`, { yearId: yr.id });
for (const [i, n] of ['Asha Demo', 'Ben Demo'].entries()) { const l = await api('POST', '/learners', { name: n, externalId: `O-${run}-${i}` }); await api('POST', `/classes/${cls.id}/enrollments`, { learnerId: l.id }); }

const cls2 = await api('POST', '/classes', { name: 'Class 5B' });
await api('POST', `/classes/${cls2.id}/year`, { yearId: yr.id });
const zed = await api('POST', '/learners', { name: 'Zed Demo', externalId: `O-${run}-z` });
await api('POST', `/classes/${cls2.id}/enrollments`, { learnerId: zed.id });

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const page = await (await browser.createBrowserContext()).newPage();
await page.setViewport({ width: 375, height: 800 });
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
await page.goto(BASE + '/app/', { waitUntil: 'networkidle0' });
await page.type('input[name=email]', mail); await page.type('input[name=password]', PW);
await Promise.all([page.waitForSelector('.shell'), page.click('button.btn')]);
await page.goto(BASE + `/app/classes/${cls.id}`, { waitUntil: 'networkidle0' });
await page.waitForSelector('.roster input[type=radio]');

await page.setOfflineMode(true);
await page.evaluate(() => dispatchEvent(new Event('offline')));
await page.waitForFunction(() => /You are offline/.test(document.body.innerText), { timeout: 5000 });
await page.evaluate(() => { for (const f of document.querySelectorAll('.roster fieldset')) f.querySelector('input[type=radio]').click(); });
await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Save/.test(b.textContent)).click());
await page.waitForFunction(() => /kept on this device/.test(document.body.innerText), { timeout: 5000 });
const drafts = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('schoolkick:draft:')).length);
assert.equal(drafts, 1, 'the unsent marks are stored on the device');
// Reload while still offline: the cached shell opens and the queued marks are still there.
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('.shell', { timeout: 10000 });
await page.waitForFunction(() => /offline/i.test(document.body.innerText), { timeout: 5000 });
assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('schoolkick:draft:')).length), 1, 'queued marks survive a reload');
// A class never opened on this device still opens offline, because rosters are kept after sign-in.
await page.goto(BASE + `/app/classes/${cls2.id}`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => /Zed Demo/.test(document.body.innerText), { timeout: 10000 });

// A colleague marks the first learner absent while this phone is offline; the offline mark then differs.
const dayNow = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const first = (await api('GET', `/classes/${cls.id}/attendance?day=${dayNow}`)).roster[0];
await api('PUT', `/classes/${cls.id}/attendance`, { day: dayNow, marks: [{ learnerId: first.learnerId, status: 'absent', reason: 'Colleague saw them leave' }] });
await page.setOfflineMode(false);
await page.evaluate(() => dispatchEvent(new Event('online')));
await page.waitForFunction(() => /replaced a different mark/.test(document.body.innerText), { timeout: 10000 });
await page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('schoolkick:draft:')), { timeout: 10000 });
const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const hist = await api('GET', `/classes/${cls.id}/attendance/history?day=${day}`);
const settled = hist.events.length;
assert.ok(settled >= 3, 'both learners recorded, plus the audited correction of the conflicting mark');
assert.equal(hist.events.filter((e) => JSON.stringify(e).includes(first.learnerId) || e.learner === first.name).length >= 2, true, 'the conflicting learner has both marks in history');
// Sending the same marks again must not create duplicates.
await api('PUT', `/classes/${cls.id}/attendance`, { day, marks: (await api('GET', `/classes/${cls.id}/attendance?day=${day}`)).roster.map((r) => ({ learnerId: r.learnerId, status: r.status })) });
assert.equal((await api('GET', `/classes/${cls.id}/attendance/history?day=${day}`)).events.length, settled, 'a repeat creates nothing');
await browser.close();
assert.deepEqual(problems, []);
console.log('offline e2e ok');
