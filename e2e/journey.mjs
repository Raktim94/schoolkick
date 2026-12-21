// Acceptance test for the workflow: a brand-new person sets up a school and runs a full term using ONLY the Playbooks screen and the
// next-step cards to find their way. No documentation page is ever opened.
//
// How it proves that:
//  - it starts from the sign-up form and reaches Playbooks through the menu (Admin, then Playbooks);
//  - for every step the Playbooks screen shows as "To do", it opens the step and follows its link; the link must land on a real
//    screen (a heading, not "This page does not exist", not refused);
//  - when a next-step card appears, it follows the card's button, which must also land on a real screen;
//  - it then does the work for that step through the API (the data entry itself is covered by other tests) and the step must turn
//    "Done" on its own, driven by the data. A step that never turns done, or has no link, fails the run.
// Needs the app running (BASE) and Chrome (CHROME). Synthetic data only. Run: node e2e/journey.mjs
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const PW = 'demo-password-123', run = Date.now().toString(36);
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.4.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}` });
const problems = [];
page.on('pageerror', (e) => problems.push(`exception: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text().slice(0, 160)}`); });
const docsOpened = [];
page.on('framenavigated', (f) => { if (f === page.mainFrame() && /\/(docs|wiki)\b/.test(new URL(f.url()).pathname)) docsOpened.push(f.url()); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);

// ---- API as the signed-in person, from inside the page (same cookie the app uses) ----
const call = (method, path, body) => page.evaluate(async (method, path, body) => {
  const r = await fetch('/api/v1' + path, { method, headers: { 'x-requested-with': 'schoolkick', ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json().catch(() => null);
  return { status: r.status, data };
}, method, path, body);
const must = async (method, path, body) => { const r = await call(method, path, body); assert.ok(r.status < 300, `${method} ${path} -> ${r.status} ${JSON.stringify(r.data)}`); return r.data; };

// ---- UI helpers: everything the person does to move around is a click on something visible ----
const clickLink = async (text, scope = 'aside.side nav, main') => {
  const ok = await page.evaluate((text, scope) => {
    const a = [...document.querySelectorAll(`${scope.split(',').map((s) => s.trim() + ' a').join(', ')}`)].find((x) => x.innerText.trim() === text || x.querySelector('b')?.innerText.trim() === text);
    if (!a) return false; a.click(); return true;
  }, text, scope);
  assert.ok(ok, `no link called "${text}" to click`);
  await wait(700);
};
const landed = async (what) => {
  await page.waitForSelector('main h1', { timeout: 10000 });
  const s = await page.evaluate(() => ({ h1: document.querySelector('main h1').innerText, text: document.querySelector('main').innerText, path: location.pathname }));
  assert.ok(!/This page does not exist/.test(s.text), `${what} landed on a missing page (${s.path})`);
  assert.ok(!/not allowed|forbidden|Problem\./i.test(s.text.slice(0, 400)), `${what} landed on a refused or failing screen (${s.path}): ${s.text.slice(0, 120)}`);
  return s;
};

// ---- 1. a brand-new person signs up ----
await page.goto(BASE + '/app/', { waitUntil: 'networkidle2' });
await page.evaluate(() => [...document.querySelectorAll('[role=tab]')].find((t) => /Create institution/.test(t.innerText)).click());
await page.waitForSelector('input[name=institution]');
await page.type('input[name=institution]', 'Journey School (synthetic data)'); await page.type('input[name=name]', 'Jaya Journey');
await page.type('input[name=email]', `owner.${run}@demo.example`); await page.type('input[name=password]', PW);
await page.click('form.auth-card button.btn');
await page.waitForSelector('.shell', { timeout: 15000 });
await wait(800);

// ---- 2. the work behind each step (the data entry itself), keyed by playbook:step. Anything missing here is checked for its link only. ----
const ctx = { learners: [] };
const ACT = {
  'year-start:year': async () => { ctx.year = (await must('POST', '/academic/years', { name: '2026-27', startsOn: '2026-04-01', endsOn: '2027-03-31' })).id; await must('POST', `/academic/years/${ctx.year}/status`, { status: 'active' }); },
  'year-start:terms': async () => { ctx.term = (await must('POST', `/academic/years/${ctx.year}/terms`, { name: 'Term 1', startsOn: '2026-04-01', endsOn: '2027-03-31' })).id; },
  'year-start:classes': async () => { ctx.cls = (await must('POST', '/classes', { name: 'Class 5A' })).id; await must('POST', `/classes/${ctx.cls}/year`, { yearId: ctx.year }); },
  'year-start:periods': async () => { ctx.period = (await must('POST', '/timetable/periods', { name: 'Period 1', ordinal: 1, startsAt: '09:00', endsAt: '09:45' })).id; },
  'year-start:timetable': async () => {
    await must('POST', '/users', { email: `teacher.${run}@demo.example`, name: 'Tara Teacher', password: PW, roles: ['teacher'] });
    ctx.teacher = (await must('GET', '/users')).users.find((u) => u.email === `teacher.${run}@demo.example`).id;
    await must('POST', `/classes/${ctx.cls}/teachers`, { userId: ctx.teacher });
    await must('POST', '/timetable/slots', { classId: ctx.cls, teacherId: ctx.teacher, periodId: ctx.period, weekday: 1 });
  },
  'year-start:structure': async () => { ctx.structure = (await must('POST', '/fees/structures', { name: 'Tuition 2026-27', kind: 'tuition', instalments: [{ label: 'Term 1', amountMinor: 500000, dueDate: '2999-01-01' }] })).id; },
  'year-start:issue': async () => { await must('POST', `/fees/structures/${ctx.structure}/issue`, { classId: ctx.cls }); },
  'admissions:programs': async () => { ctx.prog = (await must('POST', '/admissions/programs', { name: 'Class 1 intake', capacity: 30 })).id; },
  'admissions:applications': async () => { ctx.app = (await must('POST', '/admissions/applications', { programId: ctx.prog, childName: 'Ira Intake', guardianName: 'Gita Intake', guardianEmail: `ira.${run}@demo.example`, state: 'applied' })).id; },
  'admissions:review': async () => { for (const to of ['review', 'offered', 'accepted']) await must('POST', `/admissions/applications/${ctx.app}/transition`, { to }); },
  'admissions:enrolled': async () => { await must('POST', `/admissions/applications/${ctx.app}/enrol`, { classId: ctx.cls, confirmNotDuplicate: true }); },
  'daily:attendance': async () => {
    const roster = (await must('GET', `/classes/${ctx.cls}/attendance`)).roster;
    await must('PUT', `/classes/${ctx.cls}/attendance`, { marks: roster.map((r) => ({ learnerId: r.learnerId, status: 'present' })) });
  },
  'exams:assessments': async () => {
    const scheme = (await must('POST', '/grading-schemes', { name: 'Standard', bands: [{ min: 0, grade: 'F' }, { min: 40, grade: 'C' }, { min: 80, grade: 'A' }] })).id;
    const subj = (await must('POST', '/subjects', { name: 'Maths' })).id;
    ctx.asm = (await must('POST', '/assessments', { classId: ctx.cls, subjectId: subj, schemeId: scheme, termId: ctx.term, name: 'Term 1 test', maxMarks: 50, weight: 100 })).id;
  },
  'exams:entered': async () => {
    const roster = (await must('GET', `/classes/${ctx.cls}/attendance`)).roster;
    const entries = roster.map((r, i) => ({ learnerId: r.learnerId, status: 'scored', score: 30 + i }));
    await must('PUT', `/assessments/${ctx.asm}/marks`, { entries }); await must('POST', `/assessments/${ctx.asm}/submit`);
  },
  'exams:approve': async () => { await must('POST', `/assessments/${ctx.asm}/approve`); },
  'exams:release': async () => { await must('POST', `/assessments/${ctx.asm}/release`); },
  'exams:cards': async () => { for (const r of (await must('GET', `/classes/${ctx.cls}/attendance`)).roster) await must('POST', '/report-cards/issue', { learnerId: r.learnerId, yearId: ctx.year, termId: ctx.term }); },
  'year-end:plan': async () => { ctx.next = (await must('POST', '/academic/years', { name: '2027-28', startsOn: '2027-04-01', endsOn: '2028-03-31' })).id; },
};
// What each next-step card asks for, done through the API when the person follows it.
const CARD = {
  'class-needs-learners': async () => {
    for (const n of ['Asha Demo', 'Ben Demo', 'Chitra Demo']) { const { id } = await must('POST', '/learners', { name: n, externalId: `J-${run}-${ctx.learners.length}` }); await must('POST', `/classes/${ctx.cls}/enrollments`, { learnerId: id }); ctx.learners.push(id); }
  },
  'learners-need-parents': async () => {
    await must('POST', '/users', { email: `guardian.${run}@demo.example`, name: 'Gita Guardian', password: PW, roles: ['guardian'] });
    await must('POST', `/learners/${ctx.learners[0]}/guardians`, { email: `guardian.${run}@demo.example` });
  },
};

// ---- 3. the walk ----
const openPlaybooks = async () => {
  await clickLink('Admin');
  // A card may be waiting. Following it leaves this page, so come back to the Admin page afterwards (it may show the next card).
  for (let i = 0; i < 5 && await checkCard(); i++) await clickLink('Admin');
  await clickLink('Playbooks'); await landed('Playbooks');
};
const seenCards = [];
async function checkCard() {
  await wait(500);
  const card = await page.evaluate(() => { const a = document.querySelector('aside.next-card'); return a ? { id: a.dataset.step, text: a.innerText.replace(/\s+/g, ' ').slice(0, 140) } : null; });
  if (!card) return false;
  log('  card:', card.id, '-', card.text);
  seenCards.push(card.id);
  await page.click('aside.next-card a.btn'); await wait(700);
  await landed(`card ${card.id}`);
  await CARD[card.id]?.();
  return true;
}
const steps = () => page.evaluate(() => [...document.querySelectorAll('li.pb-step')].map((li) => ({ id: li.dataset.step, state: li.classList.contains('todo') ? 'todo' : li.classList.contains('done') ? 'done' : 'info', text: li.querySelector('b')?.innerText ?? '' })));

async function followStep(st) {
  await page.evaluate((id) => { const b = document.querySelector(`li.pb-step[data-step="${id}"] > button`); if (b.getAttribute('aria-expanded') !== 'true') b.click(); }, st.id); await wait(250);
  const href = await page.evaluate((id) => document.querySelector(`li.pb-step[data-step="${id}"] .pb-body a.btn`)?.getAttribute('href'), st.id);
  assert.ok(href && href.startsWith('/app'), `step "${st.text}" (${st.id}) has no link to the screen where it is done`);
  await page.click(`li.pb-step[data-step="${st.id}"] .pb-body a.btn`); await wait(700);
  return landed(`step ${st.id}`);
}
await openPlaybooks();
const visited = new Set(), unflippable = [];
for (let round = 0; round < 60; round++) {
  const list = await steps();
  const todo = list.find((s) => s.state === 'todo' && !visited.has(s.id));
  if (!todo) break;
  visited.add(todo.id);
  const where = await followStep(todo);
  log(`step ${todo.id} "${todo.text}" -> ${where.path} "${where.h1}"`);
  if (ACT[todo.id]) {
    await ACT[todo.id]();
    await openPlaybooks();
    const after = (await steps()).find((s) => s.id === todo.id);
    assert.equal(after.state, 'done', `step ${todo.id} did not turn done after its work was done`);
  } else { unflippable.push(todo.id); await openPlaybooks(); }
}
// Every step on the screen, done or routine or to do, must link to a real screen.
for (const st of await steps()) { const w = await followStep(st); log(`  link ok: ${st.id} -> ${w.path}`); await openPlaybooks(); }
const final = await steps();
const open = final.filter((s) => s.state === 'todo' && !unflippable.includes(s.id));
assert.deepEqual(open.map((s) => s.id), [], 'steps still to do although their work was done');
assert.ok(seenCards.includes('class-needs-learners'), `the "add learners" card never appeared; cards seen: ${seenCards.join(', ') || 'none'}`);
assert.deepEqual(docsOpened, [], 'a documentation page was opened');
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
log(`journey ok: ${final.filter((s) => s.state === 'done').length} steps done through Playbooks; cards followed: ${seenCards.join(', ')}; link-checked only (routine or no data entry in this test): ${unflippable.join(', ') || 'none'}`);
await browser.close();
