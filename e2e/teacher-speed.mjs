// Teacher speed: counts the real taps (trusted clicks) and key presses it takes to do the three jobs a teacher repeats, starting from the
// teacher's home screen, and fails if a budget is exceeded. Results are written to docs/teacher-speed.md by hand from this output.
//   1. mark a whole class present;
//   2. enter the marks for a class (typed one by one, and pasted as a column from a spreadsheet);
//   3. correct one mark (a teacher on a draft sheet; an administrator after the sheet was submitted, which needs a reason).
// Needs the app running (BASE) and Chrome (CHROME). Synthetic data only. Run: node e2e/teacher-speed.mjs   (MEASURE_ONLY=1 prints without failing)
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const MEASURE_ONLY = process.env.MEASURE_ONLY === '1';
const PW = 'demo-password-123', run = Date.now().toString(36), email = (n) => `${n}.${run}@demo.example`;
let cookie = '';
const api = async (method, path, body) => {
  const r = await fetch(BASE + '/api/v1' + path, { method, headers: { 'x-requested-with': 'schoolkick', 'x-forwarded-for': `10.3.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}`, ...(cookie && { cookie }), ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const data = await r.json().catch(() => null);
  assert.ok(r.ok, `${method} ${path} -> ${r.status} ${JSON.stringify(data)}`);
  return data;
};
await api('POST', '/tenants', { institution: 'Speed School (synthetic data)', name: 'Dana Demo', email: email('owner'), password: PW, timezone: 'Asia/Kolkata' });
await api('POST', '/users', { email: email('teacher'), name: 'Tara Teacher', password: PW, roles: ['teacher'] });
const tid = (await api('GET', '/users')).users.find((u) => u.email === email('teacher')).id;
const cls = (await api('POST', '/classes', { name: 'Class 5A' })).id;
await api('POST', `/classes/${cls}/teachers`, { userId: tid });
const NAMES = ['Asha', 'Ben', 'Chitra', 'Dev', 'Esha', 'Farid', 'Gauri', 'Hari'];
const kids = [];
for (const [i, n] of NAMES.entries()) { const { id } = await api('POST', '/learners', { name: `${n} Demo`, externalId: `S-${run}-${i}` }); await api('POST', `/classes/${cls}/enrollments`, { learnerId: id }); kids.push(id); }
const subj = (await api('POST', '/subjects', { name: 'Maths' })).id;
const scheme = (await api('POST', '/grading-schemes', { name: 'Standard', bands: [{ min: 0, grade: 'F' }, { min: 40, grade: 'C' }, { min: 80, grade: 'A' }] })).id;
const mkSheet = async (name) => (await api('POST', '/assessments', { classId: cls, subjectId: subj, schemeId: scheme, name, maxMarks: 50, weight: 100 })).id;
const sheetTyped = await mkSheet('Typed test'), sheetPasted = await mkSheet('Pasted test'), sheetFix = await mkSheet('Fix test');
const SCORES = [42, 35, 28, 50, 19, 44, 37, 31];

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const results = [], covered = [];
async function session(role, fn) {
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
  await page.setViewport({ width: 375, height: 800, isMobile: true, hasTouch: true });
  // Count what a person would do: trusted clicks/taps and trusted key presses (modifier keys alone do not count).
  await page.evaluateOnNewDocument(() => {
    window.__n = { taps: 0, keys: 0 };
    addEventListener('click', (e) => { if (e.isTrusted) window.__n.taps++; }, true);
    addEventListener('keydown', (e) => { if (e.isTrusted && !['Shift', 'Control', 'Meta', 'Alt'].includes(e.key)) window.__n.keys++; }, true);
  });
  await page.goto(BASE + '/app/', { waitUntil: 'networkidle2' });
  await page.type('input[name=email]', email(role)); await page.type('input[name=password]', PW); await page.click('form.auth-card button.btn');
  await page.waitForSelector('.shell'); await new Promise((r) => setTimeout(r, 800));
  const mark = () => page.evaluate(() => { window.__n = { taps: 0, keys: 0 }; });
  const read = () => page.evaluate(() => ({ ...window.__n }));
  try { await fn(page, mark, read); } finally { await ctx.close(); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clickText = async (page, sel, re) => {
  const h = await page.evaluateHandle((sel, src) => [...document.querySelectorAll(sel)].find((x) => new RegExp(src, 'i').test(x.innerText)), sel, re.source);
  assert.ok(h.asElement(), `nothing matching ${re} in ${sel}`);
  try { await h.asElement().click(); }              // a real tap, so it is counted
  catch (e) {
    if (!/covered/.test(String(e))) throw e;
    // The control is under another one, so a finger could not press it. Count it as a tap but record that it cannot be reached.
    covered.push(String(re)); await h.evaluate((el) => el.click()); await page.evaluate(() => window.__n.taps++);
  }
  await wait(500);
};
/** Tap a field and type a new value over the old one. If tapping did not select the old value, a person has to select it first (one more key). */
const retype = async (page, handle, text) => {
  await handle.click();
  const selected = await handle.evaluate((e) => e.selectionStart === 0 && e.selectionEnd === e.value.length && e.value.length > 0);
  if (!selected) { await handle.evaluate((e) => { e.select(); window.__n.keys++; }); }   // select-all: one key press (a synthetic key event does not trigger the browser's own select-all)
  await page.keyboard.type(text);
};
const savedText = (page, re) => page.waitForFunction((src) => new RegExp(src, 'i').test(document.body.innerText), { timeout: 15000 }, re.source);
const markInputs = (page) => page.$$('input[data-marks]');
/** Make sure the first empty mark field has focus; if the screen did not do that itself, the teacher has to tap it. */
const focusFirstEmpty = async (page) => {
  const focused = await page.evaluate(() => document.activeElement?.matches?.('input[data-marks]'));
  if (focused) return false;
  const inputs = await markInputs(page);
  for (const i of inputs) { if (!(await i.evaluate((e) => e.value))) { await i.click(); return true; } }
  await inputs[0].click(); return true;
};
/** Press Save if the screen has one; otherwise the screen saves by itself and we wait for it to say so. */
const saveIfNeeded = async (page, re) => {
  const hasSave = await page.evaluate(() => !![...document.querySelectorAll('.sticky-actions button.btn, .sticky-bar button.btn')].find((b) => /^Save/i.test(b.innerText) && !b.disabled));
  if (hasSave) { await clickText(page, '.sticky-actions button, .sticky-bar button', /^Save/); await savedText(page, re); return true; }
  // No Save button: the screen saves by itself. Wait until nothing is waiting to be saved and it says so.
  await page.waitForFunction(() => !document.querySelector('tr.changed') && /All changes saved/.test(document.querySelector('.marks-progress')?.innerText ?? ''), { timeout: 15000 });
  return false;
};
const record = (name, budget, n, extra = '') => { results.push({ name, taps: n.taps, keys: n.keys, budget, extra }); console.log(`${name}: ${n.taps} taps, ${n.keys} key presses ${extra}(budget: ${budget.taps} taps${budget.keys !== undefined ? `, ${budget.keys} keys` : ''})`); };

// 1. Mark a whole class present: home -> class -> mark everyone -> save.
await session('teacher', async (page, mark, read) => {
  await mark();
  await clickText(page, 'main a', /Take attendance/);
  await page.waitForSelector('.roster');
  await clickText(page, '.toolbar button', /present/i);
  await clickText(page, '.sticky-bar button', /^Save/);
  await savedText(page, /Attendance saved|saved/i);
  record('Mark a whole class present (from home)', { taps: 3, keys: 0 }, await read());
});

// 2a. Enter marks by typing, one learner after another.
await session('teacher', async (page, mark, read) => {
  await mark();
  await clickText(page, 'main a', /Enter marks for Typed test/);
  await page.waitForSelector('input[data-marks]'); await wait(400);
  await focusFirstEmpty(page);
  for (const s of SCORES) { await page.keyboard.type(String(s)); await page.keyboard.press('Enter'); }
  await saveIfNeeded(page, /Saved/);
  const n = await read();
  const typed = SCORES.reduce((a, s) => a + String(s).length + 1, 0);
  record(`Enter marks for ${SCORES.length} learners by typing (from home)`, { taps: 2, keys: typed }, n, `[typing alone is ${typed} keys] `);
  const entered = await page.evaluate(() => [...document.querySelectorAll('input[data-marks]')].map((i) => i.value));
  assert.deepEqual(entered.map(Number), SCORES, 'the typed marks are on the screen');
});

// 2b. Enter marks by pasting a column from a spreadsheet.
await session('teacher', async (page, mark, read) => {
  await mark();
  await clickText(page, 'main a', /Enter marks for Pasted test/);
  await page.waitForSelector('input[data-marks]'); await wait(400);
  const tapped = await focusFirstEmpty(page);
  const pasted = await page.evaluate((text) => {
    const el = document.activeElement; const dt = new DataTransfer(); dt.setData('text/plain', text);
    const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }); el.dispatchEvent(ev); window.__n.keys++; // Ctrl+V is one key press
    return ev.defaultPrevented;
  }, SCORES.join('\n'));
  if (!pasted) { results.push({ name: 'Paste a column of marks', taps: null, keys: null, budget: { taps: 2, keys: 1 }, extra: 'not supported' }); console.log('Paste a column of marks: not supported by this screen'); }
  else {
    await saveIfNeeded(page, /Saved/);
    record('Paste a column of marks from a spreadsheet (from home)', { taps: 2, keys: 1 }, await read());
    const entered = await page.evaluate(() => [...document.querySelectorAll('input[data-marks]')].map((i) => i.value));
    assert.deepEqual(entered.map(Number), SCORES, 'the pasted marks are on the screen');
  }
});

// 3a. Correct one mark on a draft sheet, as the teacher (already on the sheet).
await api('PUT', `/assessments/${sheetFix}/marks`, { entries: kids.map((id, i) => ({ learnerId: id, status: 'scored', score: SCORES[i] })) });
await session('teacher', async (page, mark, read) => {
  await page.goto(BASE + `/app/marks/${sheetFix}`, { waitUntil: 'networkidle2' }); await page.waitForSelector('input[data-marks]'); await wait(400);
  await mark();
  const inputs = await markInputs(page);
  await retype(page, inputs[3], '46');
  await saveIfNeeded(page, /Saved/);
  record('Correct one mark on a draft sheet (teacher, from the sheet)', { taps: 2 }, await read());
});

// 3b. Correct one mark after the sheet was submitted: needs a reason, and the old mark stays in the history.
await api('POST', `/assessments/${sheetFix}/submit`);
await session('owner', async (page, mark, read) => {
  await page.goto(BASE + `/app/marks/${sheetFix}`, { waitUntil: 'networkidle2' }); await page.waitForSelector('input[data-marks]'); await wait(400);
  await mark();
  const inputs = await markInputs(page);
  await retype(page, inputs[4], '21');
  const reason = await page.evaluateHandle(() => [...document.querySelectorAll('input')].find((i) => /Reason for correction/i.test(i.getAttribute('aria-label') ?? i.closest('label')?.innerText ?? '')));
  assert.ok(reason.asElement(), 'a reason field appears for a correction after submission');
  await reason.asElement().click(); await page.keyboard.type('Added the wrong total');
  await clickText(page, '.sticky-actions button, .sticky-bar button', /^Save/);
  await savedText(page, /Saved|correction/i);
  record('Correct one mark after submission (administrator, from the sheet)', { taps: 3 }, await read());
});
const history = await api('GET', `/assessments/${sheetFix}/marks/history?learnerId=${kids[4]}`).catch(() => null);
if (!history) results.push({ name: 'History of a corrected mark', taps: null, keys: null, budget: { taps: 0 }, extra: 'endpoint missing' });
else {
  assert.equal(history.entries.length, 2, 'the original entry is kept next to the correction');
  assert.equal(history.entries[0].score, 21); assert.equal(history.entries[0].reason, 'Added the wrong total'); assert.equal(history.entries[1].score, SCORES[4]);
  console.log('History: the original mark and the correction (with its reason) are both kept');
}

await browser.close();
const over = results.filter((r) => r.taps === null || r.taps > r.budget.taps || (r.budget.keys !== undefined && r.keys > r.budget.keys));
if (covered.length) console.log(`\nCould not be tapped (covered by another control): ${covered.join(', ')}`);
if (covered.length && !MEASURE_ONLY) { console.error('A control a person must press is covered by another'); process.exit(1); }
console.log(over.length ? `\nOver budget or missing: ${over.map((r) => r.name).join('; ')}` : '\nAll within budget');
if (over.length && !MEASURE_ONLY) process.exit(1);
