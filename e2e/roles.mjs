// Signs in as each of the six roles and visits every screen in that role's menu at phone and desktop widths, in light and dark.
// Fails on: console errors, failed or refused API calls, uncaught exceptions, sideways scroll, a page without exactly one h1,
// text fields under 16px on a phone (iOS zooms the page), touch targets under 44px on a phone, and axe serious/critical violations.
// Needs the app running (BASE) and Chrome (CHROME). Synthetic data only. Run: node e2e/roles.mjs
// Narrow a run with ROLES=teacher,guardian WIDTHS=375 THEMES=dark.
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const PW = 'demo-password-123', run = Date.now().toString(36), email = (n) => `${n}.${run}@demo.example`;
const ROLES = (process.env.ROLES ?? 'owner,registrar,teacher,finance,guardian,learner').split(',');
const WIDTHS = (process.env.WIDTHS ?? '375,1440').split(',').map(Number);
const THEMES = (process.env.THEMES ?? 'light,dark').split(',');
const axe = readFileSync(new URL('../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8');

function jar() {
  let cookie = '';
  return async (method, path, body) => {
    const r = await fetch(BASE + '/api/v1' + path, { method, headers: { 'x-requested-with': 'schoolkick', 'x-forwarded-for': `10.8.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}`, ...(cookie && { cookie }), ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const data = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(data)}`);
    return data;
  };
}

// ---- seed: one school with every role, a class, learners, a fee plan with invoices and a payment, an exam, an assessment, attendance ----
const owner = jar();
await owner('POST', '/tenants', { institution: 'Roles Demo School (synthetic data)', name: 'Dana Demo', email: email('owner'), password: PW, timezone: 'Asia/Kolkata' });
for (const [n, role, name] of [['registrar', 'registrar', 'Reena Registrar'], ['teacher', 'teacher', 'Tara Teacher'], ['finance', 'finance', 'Farah Finance'], ['guardian', 'guardian', 'Gita Guardian']])
  await owner('POST', '/users', { email: email(n), name, password: PW, roles: [role] });
const users = (await owner('GET', '/users')).users, uid = (n) => users.find((u) => u.email === email(n)).id;
const classId = (await owner('POST', '/classes', { name: 'Class 5A' })).id;
await owner('POST', `/classes/${classId}/teachers`, { userId: uid('teacher') });
const kids = [];
for (const [i, n] of ['Asha Demo', 'Ben Demo', 'Chitra Demo'].entries()) { const { id } = await owner('POST', '/learners', { name: n, externalId: `R-${run}-${i}` }); await owner('POST', `/classes/${classId}/enrollments`, { learnerId: id }); kids.push(id); }
await owner('POST', `/learners/${kids[0]}/guardians`, { email: email('guardian') });
const st = await owner('POST', '/fees/structures', { name: 'Tuition', kind: 'tuition', instalments: [{ label: 'Term 1', amountMinor: 500000, dueDate: '2026-12-01' }] });
await owner('POST', `/fees/structures/${st.id}/issue`, { classId });
const inv = (await owner('GET', '/fees/invoices')).invoices[0];
await owner('POST', `/fees/invoices/${inv.id}/payments/manual`, { amountMinor: 100000, method: 'cash', reference: 'RCPT-1' });
await owner('POST', '/exams', { name: 'Unit test 1', subjects: ['Maths', 'English'], opensOn: '2026-12-01', closesOn: '2027-01-10', feeBaseMinor: 20000 });
const gs = await owner('POST', '/grading-schemes', { name: 'Standard', bands: [{ min: 0, grade: 'F' }, { min: 40, grade: 'C' }, { min: 80, grade: 'A' }] });
const subj = await owner('POST', '/subjects', { name: 'Maths' });
const asm = await owner('POST', '/assessments', { classId, subjectId: subj.id, name: 'Unit test 1', maxMarks: 50, weight: 100, schemeId: gs.id });
await owner('POST', `/learners/${kids[0]}/portal-account`, { email: email('learner'), password: PW, guardianConsentUserId: uid('guardian') });
const day = new Date(Date.now() - 864e5 * (new Date().getUTCDay() === 1 ? 3 : new Date().getUTCDay() === 0 ? 2 : 1)).toISOString().slice(0, 10);
await owner('PUT', `/classes/${classId}/attendance`, { day, marks: (await owner('GET', `/classes/${classId}/attendance?day=${day}`)).roster.map((r, i) => ({ learnerId: r.learnerId, status: i === 1 ? 'absent' : 'present' })) });

const EXTRA = { owner: [`/learners/${kids[0]}`, `/classes/${classId}`, `/marks/${asm.id}`], registrar: [`/learners/${kids[0]}`, `/classes/${classId}`], teacher: [`/classes/${classId}`, `/marks/${asm.id}`, `/learners/${kids[0]}`], finance: [], guardian: [], learner: [] };

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const problems = new Map();
const report = (key, ctx) => { (problems.get(key) ?? problems.set(key, new Set()).get(key)).add(ctx); };
for (const role of ROLES) for (const theme of THEMES) for (const w of WIDTHS) {
  const ctxName = `${role}/${w}/${theme}`;
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
  await page.setViewport({ width: w, height: w < 600 ? 800 : 900, isMobile: w < 600, hasTouch: w < 600 });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }]);
  let route = 'sign-in';
  const add = (kind, detail) => report(`${kind} | ${route} | ${detail}`, ctxName);
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) add('console', m.text().slice(0, 160)); });
  page.on('pageerror', (e) => add('exception', e.message.slice(0, 160)));
  page.on('requestfailed', (r) => add('requestfailed', r.url().replace(BASE, '')));
  page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) add(`api ${r.status()}`, r.url().replace(BASE, '').replace(/[0-9a-f-]{36}/g, ':id')); });
  await page.goto(BASE + '/app/', { waitUntil: 'networkidle2' });
  await page.waitForSelector('input[name=email]'); await page.type('input[name=email]', email(role)); await page.type('input[name=password]', PW);
  await page.click('form.auth-card button.btn'); await page.waitForSelector('.shell', { timeout: 10000 }); await new Promise((r) => setTimeout(r, 600));
  const hrefs = (sel) => page.$$eval(sel, (as) => as.map((a) => a.getAttribute('href')).filter((h) => h?.startsWith('/app')));
  const menu = await hrefs('aside.side nav a');
  // The menu is short on purpose; every other screen is reached through the hubs and the Modules page, so those are walked too.
  const hubs = menu.filter((h) => ['/app/teaching', '/app/money', '/app/communicate', '/app/admin'].includes(h));
  await page.goto(BASE + '/app/modules', { waitUntil: 'networkidle2' }); await page.waitForSelector('main h1');
  const mods = await hrefs('main ul.modules a, main .modules-group h2 a');
  const routes = [...new Set(['/app/', ...menu, '/app/modules', ...hubs, ...mods, '/app/security', ...EXTRA[role].map((r) => '/app' + r)])];
  for (route of routes) {
    await page.goto(BASE + route, { waitUntil: 'networkidle2' }).catch((e) => add('navigation', e.message.slice(0, 80)));
    await new Promise((r) => setTimeout(r, 350));
    const m = await page.evaluate((w) => {
      const out = { over: document.documentElement.scrollWidth - innerWidth, small: [], tiny: [], h1: document.querySelectorAll('h1').length, text: document.body.innerText.slice(0, 120) };
      if (w >= 600) return out;
      const vis = (e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width && r.height && cs.visibility !== 'hidden' && cs.display !== 'none' && !e.closest('[hidden]') && r.right > 0 && r.left < innerWidth + 1; };
      for (const e of document.querySelectorAll('input:not([type=hidden]),select,textarea')) if (vis(e) && parseFloat(getComputedStyle(e).fontSize) < 16 && !['checkbox', 'radio'].includes(e.type)) out.tiny.push(e.name || e.type);
      for (const e of document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=tab],[role=switch],summary')) {
        if (!vis(e) || e.matches('a.skip')) continue;
        const cs = getComputedStyle(e);
        if (e.matches('a') && cs.display === 'inline' && e.closest('p,li,td,span,small')) continue; // a link inside a sentence
        const box = e.matches('input[type=checkbox],input[type=radio]') ? (e.closest('label') ?? e) : e;
        const r = box.getBoundingClientRect();
        if (r.height < 44 || r.width < 44) out.small.push(`${e.tagName.toLowerCase()} "${(e.textContent || e.getAttribute('aria-label') || e.name || '').trim().slice(0, 20)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
      return out;
    }, w);
    if (m.over > 1) add('sideways scroll', `+${m.over}px`);
    if (m.h1 !== 1) add('h1 count', String(m.h1));
    if (m.tiny.length) add('text field under 16px', m.tiny.slice(0, 3).join(','));
    for (const s of m.small) add('touch target under 44px', s);
    if (/This page does not exist/.test(m.text)) add('not found', route);
    await page.evaluate(axe); const ax = await page.evaluate(() => axe.run(document, { resultTypes: ['violations'] }));
    for (const v of ax.violations) if (['serious', 'critical'].includes(v.impact)) add(`axe ${v.id}`, `${v.impact}, e.g. ${v.nodes[0].target.join(' ')}`.slice(0, 120));
  }
  await ctx.close();
  console.error(`checked ${ctxName}: ${routes.length} screens`);
}
await browser.close();
if (problems.size) {
  console.error(`\n${problems.size} problem(s):`);
  for (const [k, v] of problems) console.error(`- ${k}  [${[...v].slice(0, 3).join(', ')}${v.size > 3 ? ` +${v.size - 3}` : ''}]`);
  process.exit(1);
}
console.log('roles e2e ok');
