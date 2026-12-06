// Seeds a small synthetic school through the public API, then screenshots the newer staff screens with real rows in them
// (learner profile, marks, transport, library, events). Output: docs/screenshots/app-<name>-{desktop,mobile}.png
// Needs the app running (BASE) and Chrome (CHROME). Run: node e2e/module-shots.mjs
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const OUT = process.env.OUT ?? new URL('../docs/screenshots/', import.meta.url).pathname;
const PW = 'demo-password-123', run = Date.now().toString(36), email = (n) => `${n}.${run}@demo.example`;
let cookie = '';
const api = async (method, path, body, soft = false) => {
  const r = await fetch(BASE + '/api/v1' + path, { method, headers: { 'x-requested-with': 'schoolkick', ...(cookie && { cookie }), 'x-forwarded-for': `10.8.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}`, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const data = await r.json().catch(() => null);
  if (!r.ok) { if (soft) { console.warn(`skipped ${method} ${path} -> ${r.status} ${JSON.stringify(data)}`); return null; } assert.fail(`${method} ${path} -> ${r.status} ${JSON.stringify(data)}`); }
  return data;
};
const day = (back) => new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);
const ahead = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

await api('POST', '/tenants', { institution: 'Greenfield Public School (demo data)', name: 'Dana Demo', email: email('owner'), password: PW, timezone: 'Asia/Kolkata' });
const yr = await api('POST', '/academic/years', { name: '2026-27', startsOn: '2026-04-01', endsOn: '2027-03-31' });
await api('POST', `/academic/years/${yr.id}/terms`, { name: 'Term 1', startsOn: '2026-04-01', endsOn: '2026-09-30' });
await api('POST', `/academic/years/${yr.id}/status`, { status: 'active' });
const cls = await api('POST', '/classes', { name: 'Class 6A' });
await api('POST', `/classes/${cls.id}/year`, { yearId: yr.id });
const names = ['Asha Demo', 'Ben Demo', 'Chitra Demo', 'Dev Demo', 'Esha Demo', 'Farid Demo', 'Gauri Demo', 'Hari Demo'];
const learners = [];
for (const [i, n] of names.entries()) { const l = await api('POST', '/learners', { name: n, externalId: `G-${run}-${i}` }); await api('POST', `/classes/${cls.id}/enrollments`, { learnerId: l.id }); learners.push(l.id); }

// attendance history so the learner profile and overview have a pattern
const pick = (s) => { const v = (s * 7919) % 100; return v < 82 ? 'present' : v < 90 ? 'late' : v < 97 ? 'absent' : 'excused'; };
let seed = 3;
for (let back = 24; back >= 1; back--) {
  const d = day(back), dow = new Date(d + 'T00:00:00Z').getUTCDay(); if (dow === 0 || dow === 6) continue;
  const roster = (await api('GET', `/classes/${cls.id}/attendance?day=${d}`)).roster;
  await api('PUT', `/classes/${cls.id}/attendance`, { day: d, marks: roster.map((r) => ({ learnerId: r.learnerId, status: pick(seed++) })) }, true);
}

// marks: two released assessments so the sheet and the report card have numbers
const maths = await api('POST', '/subjects', { name: 'Mathematics' }), sci = await api('POST', '/subjects', { name: 'Science' });
const sch = await api('POST', '/grading-schemes', { name: 'Standard', bands: [{ grade: 'A', min: 80 }, { grade: 'B', min: 60 }, { grade: 'C', min: 40 }, { grade: 'D', min: 0 }] });
const scores = [46, 38, 41, 29, 44, 33, 48, 25];
let asmId;
for (const [subj, nm] of [[maths, 'Unit test 1'], [sci, 'Unit test 1']]) {
  const a = await api('POST', '/assessments', { classId: cls.id, subjectId: subj.id, schemeId: sch.id, name: nm, maxMarks: 50, weight: 100 });
  asmId ??= a.id;
  await api('PUT', `/assessments/${a.id}/marks`, { entries: learners.map((id, i) => ({ learnerId: id, status: 'scored', score: Math.min(50, scores[i] + (subj === sci ? (i % 3) - 1 : 0)) })) });
  await api('POST', `/assessments/${a.id}/submit`, {}, true); await api('POST', `/assessments/${a.id}/approve`, {}, true); await api('POST', `/assessments/${a.id}/release`, {}, true);
}
const term = (await api('GET', '/academic/years', undefined, true))?.years?.[0]?.terms?.[0];

// transport
const route = await api('POST', '/transport/routes', { name: 'Route 1 · Lakeside', morningTime: '07:10', eveningTime: '15:40' });
await api('POST', '/transport/routes', { name: 'Route 2 · Market Road', morningTime: '07:25', eveningTime: '15:55' });
const stops = [];
for (const [i, [n, t]] of [['Lakeside gate', '07:10'], ['Temple junction', '07:18'], ['Water tank', '07:26']].entries()) stops.push((await api('POST', '/transport/stops', { routeId: route.id, name: n, seq: i + 1, pickupTime: t })).id);
const veh = await api('POST', '/transport/vehicles', { regNo: 'WB-76-A-1042', capacity: 32, routeId: route.id });
await api('POST', '/transport/vehicle-documents', { vehicleId: veh.id, kind: 'insurance', expiresOn: ahead(18) }, true);
await api('POST', '/transport/vehicle-documents', { vehicleId: veh.id, kind: 'fitness', expiresOn: ahead(210) }, true);
await api('POST', '/transport/drivers', { name: 'Mohan Driver', phone: '9000000001', licenceNo: 'DL-DEMO-0001', licenceExpiresOn: ahead(400), vehicleId: veh.id }, true);
for (const [i, id] of learners.slice(0, 5).entries()) await api('POST', '/transport/assignments', { routeId: route.id, stopId: stops[i % 3], learnerId: id }, true);

// library
const lib = [['The Jungle Book', 'Rudyard Kipling', ['LB-1001', 'LB-1002']], ['Malgudi Days', 'R. K. Narayan', ['LB-1003']], ['Wings of Fire', 'A. P. J. Abdul Kalam', ['LB-1004', 'LB-1005']], ['Panchatantra Tales', 'Vishnu Sharma', ['LB-1006']]];
for (const [title, author, barcodes] of lib) await api('POST', '/library/books', { title, author, barcodes }, true);
await api('POST', '/library/issue', { barcode: 'LB-1001', learnerId: learners[0] }, true);
await api('POST', '/library/issue', { barcode: 'LB-1003', learnerId: learners[2] }, true);
await api('POST', '/library/issue', { barcode: 'LB-1004', learnerId: learners[4] }, true);

// events
for (const [title, d, loc, det] of [['Annual sports day', ahead(12), 'School ground', 'Races from 9:00. Families welcome from 10:00.'], ['Parent-teacher meeting, Class 6', ahead(20), 'Classrooms', 'Ten-minute slots; ask the class teacher to book one.'], ['Science fair', ahead(35), 'Main hall', 'Projects from every class, judged by visiting teachers.']])
  await api('POST', '/events', { title, startsOn: d, location: loc, details: det, audience: { kind: 'all' } }, true);

const SHOTS = [['learner', `/learners/${learners[0]}`, true], ['marks', `/marks/${asmId}`, false], ['transport-routes', '/transport', false], ['library', '/library', false], ['events', '/events', false]];
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const problems = [];
for (const [w, h, label] of [[1440, 900, 'desktop'], [375, 812, 'mobile']]) {
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
  await page.setViewport({ width: w, height: h });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`${label} console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`${label} exception: ${e.message}`));
  await page.goto(BASE + '/app/', { waitUntil: 'networkidle0' });
  await page.waitForSelector('input[name=email]');
  await page.type('input[name=email]', email('owner')); await page.type('input[name=password]', PW);
  await Promise.all([page.waitForSelector('.shell', { timeout: 10000 }), page.click('button.btn')]);
  for (const [name, path, full] of SHOTS) {
    await page.goto(BASE + '/app' + path, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.shell #main h1', { timeout: 8000 }).catch(() => problems.push(`${label} ${path}: no heading`));
    await new Promise((r) => setTimeout(r, 250));
    await page.screenshot({ path: `${OUT}/app-${name}-${label}.png`, fullPage: full || label === 'mobile' });
  }
  await ctx.close();
}
await browser.close();
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`module shots ok: ${SHOTS.length} screens x 2 widths -> ${OUT}`);
