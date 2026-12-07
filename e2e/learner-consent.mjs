// Student sign-ins from a CSV: an older student gets an account at once, a younger one waits, and the linked parent answers on their own screen.
// Needs the app running (BASE) and Chrome (CHROME).
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const BASE = process.env.BASE ?? 'http://localhost:3847', CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const run = Date.now().toString(36), PW = 'demo-password-123', owner = `o.${run}@consent.example`, mum = `mum.${run}@consent.example`;
const problems = [];
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const open = async () => { const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: 390, height: 900 }); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); }); p.on('pageerror', (e) => problems.push(String(e))); return p; };
const see = (p, text, ms = 8000) => p.waitForFunction((t) => document.body.innerText.includes(t), { timeout: ms }, text).catch(async (e) => { console.error('waiting for:', text, '\n', (await p.evaluate(() => document.body.innerText)).slice(0, 900), problems); throw e; });
const click = async (p, text, sel = 'button, a.btn') => { const h = await p.evaluateHandle((t, s) => [...document.querySelectorAll(s)].find((e) => e.textContent.trim().startsWith(t) && !e.disabled), text, sel); assert.ok(h.asElement(), `no ${text}`); await h.asElement().click(); };
const paste = (p, sel, text) => p.$eval(sel, (el, v) => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }, text);

// the school, set up through the API: two students, one parent linked to the younger, dates of birth recorded
let cookie = '';
const api = async (method, path, body, type = 'application/json') => { const r = await fetch(BASE + '/api/v1' + path, { method, headers: { 'content-type': type, 'x-requested-with': 'schoolkick', cookie }, body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : body }); cookie = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ') || cookie; return { s: r.status, d: await r.json().catch(() => null) }; };
assert.equal((await api('POST', '/tenants', { institution: `Consent ${run}`, name: 'Sam Owner', email: owner, password: PW, timezone: 'Asia/Kolkata' })).s, 201);
assert.equal((await api('POST', '/users', { email: mum, name: 'Meera Mum', password: PW, roles: ['guardian'] })).s, 201);
const pv = await api('POST', '/imports/preview?kind=learners', `name,external_id,class,guardian_email\nOlder Olive,C1,9A,\nYounger Yash,C2,9A,${mum}`, 'text/csv');
assert.equal((await api('POST', `/imports/${pv.d.batchId}/apply`)).s, 200);
const ls = (await api('GET', '/learners')).d.learners;
for (const [ext, dob] of [['C1', '2006-05-05'], ['C2', '2018-02-02']]) assert.equal((await api('PUT', `/learners/${ls.find((l) => l.external_id === ext).id}/profile`, { dob })).s, 200);

// staff upload the file in the Import centre and see who waits
const staff = await open();
await staff.goto(BASE + '/app/', { waitUntil: 'networkidle0' });
await staff.type('input[name=email]', owner); await staff.type('input[name=password]', PW);
await Promise.all([staff.waitForSelector('.shell'), staff.click('form.auth-card button.btn')]);
await staff.goto(BASE + '/app/imports', { waitUntil: 'networkidle0' });
await staff.select('main select', 'learner_accounts');
await paste(staff, 'textarea', `student_id,email,date_of_birth\nC1,olive.${run}@consent.example,\nC2,yash.${run}@consent.example,`);
await click(staff, 'Check');
await see(staff, '2 rows look good'); await see(staff, 'This will add 1 new student sign-in, 1 request to a parent'); await see(staff, 'Waiting for a parent'); await see(staff, 'Under 13: a parent will be asked to consent');
await click(staff, 'Import 2 rows'); await see(staff, '1 new sign-in');
await see(staff, '1 student is waiting for a parent to consent');

// the parent sees the request on their home screen and allows it
const parent = await open();
await parent.goto(BASE + '/app/', { waitUntil: 'networkidle0' });
await parent.type('input[name=email]', mum); await parent.type('input[name=password]', PW);
await Promise.all([parent.waitForSelector('.shell'), parent.click('form.auth-card button.btn')]);
await see(parent, 'Sign-in requests for your children'); await see(parent, 'Younger Yash'); await see(parent, `yash.${run}@consent.example`);
await click(parent, 'Allow', 'button'); await see(parent, 'Sign-in created for Younger Yash.');
await parent.waitForFunction(() => !document.body.innerText.includes('Allow'), { timeout: 5000 });
assert.deepEqual(problems.filter((p) => !/favicon|Failed to load resource/.test(p)), [], 'no console errors');
await browser.close();
console.log('learner consent e2e passed');
