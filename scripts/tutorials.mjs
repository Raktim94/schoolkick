// Records short, action-only tutorial videos (issue #80) from a running app: a pointer, the clicks, a one-line title, nothing else.
// Needs the app on BASE (use an empty database: it signs up its own synthetic school), Chrome and ffmpeg.
// ONLY=6,7 records just those numbers.
// Run: BASE=http://localhost:3851 OUT=~/Videos/SchoolKick/tutorials node scripts/tutorials.mjs
import puppeteer from 'puppeteer-core';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const OUT = process.env.OUT ?? `${homedir()}/Videos/SchoolKick/tutorials`;
const PW = 'demo-password-123', run = Date.now().toString(36), email = (n) => `${n}.${run}@demo.example`;
let cookie = '';
const api = async (method, path, body) => {
  const r = await fetch(BASE + '/api/v1' + path, { method, headers: { 'x-requested-with': 'schoolkick', ...(cookie && { cookie }), ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(data)}`);
  return data;
};
await api('POST', '/tenants', { institution: 'Sunrise School (sample data)', name: 'Dana Demo', email: email('office'), password: PW, timezone: 'Asia/Kolkata' });
await api('POST', '/users', { email: email('teacher'), name: 'Tara Teacher', password: PW, roles: ['teacher'] });
const tid = (await api('GET', '/users')).users.find((u) => u.email === email('teacher')).id;
const cls = (await api('POST', '/classes', { name: 'Class 5A' })).id;
await api('POST', `/classes/${cls}/teachers`, { userId: tid });
for (const [i, n] of ['Asha Rao', 'Ben Thomas', 'Chitra Nair', 'Dev Sharma', 'Esha Gupta'].entries()) { const { id } = await api('POST', '/learners', { name: n, externalId: `S-${i + 1}` }); await api('POST', `/classes/${cls}/enrollments`, { learnerId: id }); }
const subjectId = (await api('POST', '/subjects', { name: 'Maths' })).id;
const schemeId = (await api('POST', '/grading-schemes', { name: 'Standard', bands: [{ min: 0, grade: 'F' }, { min: 40, grade: 'C' }, { min: 80, grade: 'A' }] })).id;
await api('POST', '/assessments', { classId: cls, subjectId, schemeId, name: 'Unit test 1', maxMarks: 50, weight: 100 });
const st = await api('POST', '/fees/structures', { name: 'Tuition', kind: 'tuition', instalments: [{ label: 'Term 1', amountMinor: 500000, dueDate: '2027-01-15' }] });
await api('POST', `/fees/structures/${st.id}/issue`, { classId: cls });

// A year and one set of released marks, so report cards have something to show.
const year = await api('POST', '/academic/years', { name: '2026-27', startsOn: '2026-04-01', endsOn: '2027-03-31' });
await api('POST', `/academic/years/${year.id}/status`, { status: 'active' });
const done = (await api('POST', '/assessments', { classId: cls, subjectId, schemeId, name: 'Term 1 exam', maxMarks: 100, weight: 100 })).id;
const roster = (await api('GET', `/assessments/${done}/marks`)).roster;
await api('PUT', `/assessments/${done}/marks`, { entries: roster.map((r, i) => ({ learnerId: r.learnerId, status: 'scored', score: 55 + i * 9 })) });
for (const step of ['submit', 'approve', 'release']) await api('POST', `/assessments/${done}/${step}`);

mkdirSync(OUT, { recursive: true });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const ONLY = process.env.ONLY?.split(',');
async function video(file, title, role, start, steps) {
  if (ONLY && !ONLY.includes(file.split('-')[0])) return;
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
  await page.setBypassCSP(true);
  await page.setViewport({ width: 1280, height: 720 });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await page.goto(BASE + '/app/', { waitUntil: 'networkidle2' });
  await page.type('input[name=email]', email(role)); await page.type('input[name=password]', PW); await page.click('form.auth-card button.btn');
  await page.waitForSelector('.shell'); await wait(1200);
  await page.goto(BASE + '/app' + start, { waitUntil: 'networkidle2' }); await wait(1200);
  await page.evaluate((title) => {
    const bar = document.createElement('div'); bar.textContent = title;
    bar.style.cssText = 'position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:99999;background:#111;color:#fff;font:600 22px system-ui;padding:10px 22px;border-radius:999px;pointer-events:none;white-space:nowrap';
    const dot = document.createElement('div');
    dot.style.cssText = 'position:fixed;left:640px;top:360px;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:rgba(242,169,0,.55);border:2px solid #7a5500;z-index:100000;pointer-events:none;transition:left .45s ease,top .45s ease,transform .15s';
    document.body.append(bar, dot); window.__dot = dot;
  }, title);
  const recorder = await page.screencast({ path: `${OUT}/${file}.webm` });
  const find = async (selector, text) => {
    const h = await page.waitForFunction((s, t) => [...document.querySelectorAll(s)].find((e) => e.getClientRects().length && (!t || new RegExp(t).test(e.innerText.trim()))), { timeout: 8000 }, selector, text ?? '');
    const el = h.asElement(); await el.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'smooth' })); await wait(500);
    const box = await el.boundingBox();
    await page.evaluate((x, y) => { window.__dot.style.left = `${x}px`; window.__dot.style.top = `${y}px`; }, box.x + Math.min(box.width / 2, 140), box.y + box.height / 2);
    await wait(650); return el;
  };
  const tap = async (selector, text) => { const el = await find(selector, text); await page.evaluate(() => { window.__dot.style.transform = 'scale(.6)'; }); await wait(150); await page.evaluate(() => { window.__dot.style.transform = ''; }); await el.click(); await wait(700); };
  const type = async (selector, value) => { await tap(selector); await page.keyboard.type(value, { delay: 70 }); await wait(300); };
  await wait(900);
  await steps({ page, tap, type, find });
  await wait(2200);
  await recorder.stop(); await ctx.close();
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/${file}.webm`, '-vf', 'fps=30,scale=1280:720', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${OUT}/${file}.mp4`]);
  rmSync(`${OUT}/${file}.webm`);
  console.log(`${OUT}/${file}.mp4`);
}

await video('1-add-a-student', 'Add a student', 'office', '/learners', async ({ tap, type }) => {
  await tap('main button', '^Add learner$');
  await type('input[name=name]', 'Farid Khan');
  await type('input[name=ext]', 'S-6');
  await type('input[name=class]', 'Class 5A');
  await tap('main button', '^Save learner$');
});
await video('2-take-attendance', 'Take attendance', 'teacher', '/', async ({ tap, page }) => {
  await tap('main a', 'Take attendance');
  await page.waitForSelector('.roster');
  await tap('.toolbar button', '[Pp]resent');
  await tap('.sticky-bar button', '^Save');
});
await video('3-enter-marks', 'Enter marks', 'teacher', '/marks', async ({ tap, page, find }) => {
  await tap('main .cards a', '^Enter marks$');
  await find('input[data-marks]');
  await tap('input[data-marks]');
  for (const mark of ['42', '35', '48', '29', '44', '38']) { await page.keyboard.type(mark, { delay: 120 }); await page.keyboard.press('Enter'); await wait(500); }
  await find('.marks-progress', 'All changes saved');
});
await video('4-record-a-fee', 'Record a fee payment', 'office', '/fees', async ({ tap, type, find }) => {
  await tap('main button', '^Record payment$');
  await type('input[name=ref]', 'Slip 104');
  await tap('main button', '^Record and issue receipt$');
  await tap('main a', '^Open receipt');
  await find('main h1', '^Receipt ');
  await find('.verify');
});
await video('5-send-a-notice', 'Send a notice to families', 'office', '/notices', async ({ tap, type }) => {
  await type('input[name=title]', 'Sports day');
  await type('textarea[name=body]', 'Friday, 9 am. Please bring a water bottle.');
  await tap('main button', '^Save draft$');
  await tap('main button', '^Publish');
});
await video('6-set-up', 'Set up: add classes', 'office', '/setup', async ({ tap, type, find }) => {
  await tap('.step-head', 'Add your classes');
  await type('.step-body textarea', 'Class 6A\nClass 6B');
  await tap('.step-body button', '^Check$');
  await tap('.step-body button', '^Import 2 rows$');
  await find('.step-head', '3 classes ready');
});
await video('7-import-centre', 'Import students from a spreadsheet', 'office', '/imports', async ({ tap, type, find }) => {
  await type('.ibox textarea', 'name,external_id,class\nIrfan Ali,S-11,Class 5A\nJaya Das,S-12,Class 5A');
  await tap('.ibox button', '^Check$');
  await tap('.ibox button', '^Import 2 rows$');
  await find('main td', '^Imported$');
});
await video('8-set-homework', 'Set homework', 'teacher', '/homework', async ({ tap, type, find, page }) => {
  const form = 'main form.row:first-of-type';
  await tap(`${form} select[name=classId]`); await page.select(`${form} select[name=classId]`, cls); await page.keyboard.press('Escape'); await wait(500);
  await type(`${form} input[name=title]`, 'Fractions: page 24');
  await find(`${form} input[name=dueOn]`); await page.$eval(`${form} input[name=dueOn]`, (e) => { e.value = '2027-01-08'; }); await wait(700);
  await tap(`${form} button`, '^Set homework$');
  await find('main li b', '^Fractions');
});
await video('9-timetable', 'Build the timetable', 'office', '/timetable', async ({ tap, type, find, page }) => {
  const pick = async (name, value) => { const s = `form select[name=${name}]`; await tap(s); await page.select(s, value ?? await page.$eval(s, (e) => e.options[1].value)); await page.keyboard.press('Escape'); await wait(500); };
  const time = async (name, value) => { await find(`input[name=${name}]`); await page.$eval(`input[name=${name}]`, (e, v) => { e.value = v; }, value); await wait(600); };
  await tap('details summary', '^Periods and rooms');
  await type('input[name=name]', 'Period 1');
  await type('input[name=ordinal]', '1');
  await time('startsAt', '09:00'); await time('endsAt', '09:45');
  await tap('details button', '^Add period$');
  await tap('details summary', '^Schedule a lesson');
  await pick('classId', cls); await pick('teacherId', tid); await pick('periodId'); await pick('weekday', '5');
  await tap('details button', '^Schedule$');
  await tap('main select'); await page.select('main select', cls); await page.keyboard.press('Escape'); await wait(700);
  await find('.week li b', '^Period 1$');
});
await video('10-report-cards', 'Issue report cards', 'office', '/report-cards', async ({ tap, find, page }) => {
  await tap('details summary', '^Issue for a whole class');
  const pick = async (name, value) => { const s = `details select[name=${name}]`; await tap(s); await page.select(s, value); await page.keyboard.press('Escape'); await wait(500); };
  await pick('classId', cls); await pick('yearId', year.id);
  await tap('details button', '^Issue for the class$');
  await find('main li a', '^Report card PDF$');
});
await browser.close();
