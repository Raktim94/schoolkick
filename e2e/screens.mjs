// Visits every staff screen at phone and desktop widths, fails on console errors, uncaught exceptions, horizontal overflow
// or axe-core violations. Needs the app running (BASE) and Chrome (CHROME). Run: node e2e/screens.mjs
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const PW = 'demo-password-123', run = Date.now().toString(36), email = (n) => `${n}.${run}@demo.example`;
let cookie = '';
const api = async (method, path, body) => {
  const r = await fetch(BASE + '/api/v1' + path, { method, headers: { 'x-requested-with': 'schoolkick', ...(cookie && { cookie }), 'x-forwarded-for': `10.7.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}`, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
  assert.ok(r.ok, `${method} ${path} -> ${r.status} ${await r.clone().text()}`);
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return r.json().catch(() => null);
};
await api('POST', '/tenants', { institution: 'Screens Demo School (synthetic data)', name: 'Dana Demo', email: email('owner'), password: PW, timezone: 'Asia/Kolkata' });

// Seed: a year, a class with learners, a subject, a grading scheme and a draft assessment.
const yr = await api('POST', '/academic/years', { name: '2026-27', startsOn: '2026-04-01', endsOn: '2027-03-31' });
await api('POST', `/academic/years/${yr.id}/terms`, { name: 'Term 1', startsOn: '2026-04-01', endsOn: '2026-09-30' });
await api('POST', `/academic/years/${yr.id}/status`, { status: 'active' });
const cls = await api('POST', '/classes', { name: 'Class 6A' });
await api('POST', `/classes/${cls.id}/year`, { yearId: yr.id });
let firstLearner; const kids = [];
for (const [i, n] of ['Asha Demo', 'Ben Demo', 'Chitra Demo'].entries()) { const l = await api('POST', '/learners', { name: n, externalId: `S-${run}-${i}` }); await api('POST', `/classes/${cls.id}/enrollments`, { learnerId: l.id }); firstLearner ??= l.id; kids.push(l.id); }
const subj = await api('POST', '/subjects', { name: 'Maths' });
const sch = await api('POST', '/grading-schemes', { name: 'Standard', bands: [{ grade: 'A', min: 80 }, { grade: 'B', min: 50 }, { grade: 'C', min: 0 }] });
// Released results in three subjects and one issued report card, so the report card and results screens are checked with real content.
const term = (await api('GET', '/academic/years')).years.find((y) => y.id === yr.id).terms[0];
for (const [name, max, scores] of [['Science', 50, [40, 22, 45]], ['English', 100, [72, 'absent', 88]], ['Hindi', 100, [65, 58, 91]]]) {
  const sb = await api('POST', '/subjects', { name }), as = await api('POST', '/assessments', { classId: cls.id, subjectId: sb.id, schemeId: sch.id, termId: term.id, name: `${name} term test`, maxMarks: max, weight: 100 });
  await api('PUT', `/assessments/${as.id}/marks`, { entries: kids.map((id, i) => scores[i] === 'absent' ? { learnerId: id, status: 'absent' } : { learnerId: id, status: 'scored', score: scores[i] }) });
  for (const step of ['submit', 'approve', 'release']) await api('POST', `/assessments/${as.id}/${step}`);
}
await api('POST', '/report-cards/issue', { learnerId: kids[0], yearId: yr.id, termId: term.id });
const asm = await api('POST', '/assessments', { classId: cls.id, subjectId: subj.id, schemeId: sch.id, name: 'Unit test 1', maxMarks: 50, weight: 100 });
const SCREENS = (process.env.SCREENS ?? `/setup,/data-rights,/years,/reports,/college,/transcripts,/exam-schedule,/gate,/homework,/notices,/learners/${firstLearner},/staff,/leave,/timetable,/admissions,/fee-plans,/household,/messages,/data-safety,/marks,/marks/${asm.id},/report-cards,/classes,/learners,/fees,/exams,/people,/events,/talk,/transport,/library,/hostel,/welfare,/inventory,/certificates,/imports,/integrations,/roles,/campuses,/payroll,/faculty,/placements`).split(',');
const axe = readFileSync(new URL('../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8');
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const problems = [];
for (const [w, h] of [[375, 800], [1280, 900]]) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  if (process.env.UI_LANG) await page.evaluateOnNewDocument((l) => localStorage.setItem('sk.lang', l), process.env.UI_LANG);
  await page.setViewport({ width: w, height: h });
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`${w}px console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`${w}px exception: ${e.message}`));
  await page.goto(BASE + '/app/', { waitUntil: 'networkidle0' });
  await page.waitForSelector('input[name=email]', { timeout: 10000 }).catch(async (e) => { console.error(problems.join('\n'), (await page.evaluate(() => document.body.innerText)).slice(0, 300)); throw e; });
  await page.type('input[name=email]', email('owner'));
  await page.type('input[name=password]', PW);
  await Promise.all([page.waitForSelector('.shell', { timeout: 10000 }), page.click('button.btn')]);
  for (const s of SCREENS) {
    await page.goto(BASE + '/app' + s, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.shell #main h1', { timeout: 8000 }).catch(() => problems.push(`${w}px ${s}: signed-in screen did not render a heading`));
    if (await page.$('.auth')) problems.push(`${w}px ${s}: bounced to the sign-in page`);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (over > 1) problems.push(`${w}px ${s}: horizontal overflow ${over}px`);
    // Controls that run past the card they sit in (the page itself can still fit, so the check above misses them).
    const spill = await page.evaluate(() => [...document.querySelectorAll('#main .card input, #main .card select, #main .card button')].filter((e) => { const c = e.closest('.card').getBoundingClientRect(); return e.getBoundingClientRect().right > c.right + 1; }).length);
    if (spill) problems.push(`${w}px ${s}: ${spill} control(s) run past their card`);
    await page.evaluate(axe);
    const res = await page.evaluate(() => axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }));
    for (const v of res.violations) problems.push(`${w}px ${s}: axe ${v.id} (${v.nodes.length}) ${v.help}`);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${w}${s.replace(/\//g, '_')}.png`, fullPage: true });
  }
  if (w === 1280) { // functional check: enter marks, save, submit
    await page.goto(BASE + `/app/marks/${asm.id}`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('input[type=number]');
    const inputs = await page.$$('input[type=number]');
    for (const [i, v] of ['45', '30', '12'].entries()) await inputs[i].type(v);
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Save/.test(b.textContent)).click());
    await page.waitForFunction(() => /Saved 3 entries/.test(document.body.innerText), { timeout: 8000 }).catch(() => problems.push('marks: save did not confirm'));
    await page.waitForFunction(() => { const b = [...document.querySelectorAll('button')].find((x) => /Submit for approval/.test(x.textContent)); return b && !b.disabled; }, { timeout: 8000 }).catch(() => problems.push('marks: submit stayed disabled after save'));
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Submit for approval/.test(b.textContent)).click());
    await page.waitForFunction(() => /Submitted for approval/.test(document.body.innerText), { timeout: 8000 }).catch(() => problems.push('marks: submit did not confirm'));
  }
  await ctx.close();
}
// A learner account (13 or over, so no consent needed) sees its own home screen.
await api('PUT', `/learners/${firstLearner}/profile`, { dob: '2008-01-01' });
await api('POST', `/learners/${firstLearner}/portal-account`, { email: email('learner'), password: PW });
{
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
  await page.setViewport({ width: 375, height: 800 });
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`learner console: ${m.text()}`); });
  await page.goto(BASE + '/app/', { waitUntil: 'networkidle0' });
  await page.waitForSelector('input[name=email]');
  await page.type('input[name=email]', email('learner')); await page.type('input[name=password]', PW);
  await Promise.all([page.waitForSelector('.shell', { timeout: 10000 }), page.click('button.btn')]);
  await page.waitForFunction(() => /Hello, /.test(document.querySelector('#main h1')?.textContent ?? ''), { timeout: 8000 }).catch(() => problems.push('learner: no greeting'));
  if (await page.evaluate(() => /fee/i.test(document.querySelector('nav')?.textContent ?? ''))) problems.push('learner: fees visible in navigation');
  await page.evaluate(axe);
  for (const v of (await page.evaluate(() => axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }))).violations) problems.push(`learner: axe ${v.id} ${v.help}`);
  await ctx.close();
}
await browser.close();
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`ok: ${SCREENS.length} screens x 2 widths, no console errors, overflow or axe violations`);
