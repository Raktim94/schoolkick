// Everyday corrections from the screens, on a phone and a desktop: fix and switch off a person, rename a class, record a leaver and
// re-admit, edit and delete homework, find an invoice, and no picker or money cell breaking the layout (docs/ux-audit-2027.md).
// Seeds one school through the API (synthetic data). Needs the app running (BASE) and Chrome (CHROME). Run: node e2e/corrections.mjs
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const PW = 'demo-password-123', LONG = 'Venkata Subramanian Lakshminarasimhan Chidambaram-Raghunathan Iyer';
const ip = () => `10.8.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const problems = [];
for (const width of [375, 1440]) {
  const run = `${width}${Date.now().toString(36)}`, email = (n) => `${n}.${run}@demo.example`;
  let cookie = '';
  const api = async (method, path, body) => {
    const r = await fetch(BASE + '/api/v1' + path, { method, headers: { 'x-requested-with': 'schoolkick', 'x-forwarded-for': ip(), ...(cookie && { cookie }), ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const data = await r.json().catch(() => null);
    assert.ok(r.ok, `${method} ${path} -> ${r.status} ${JSON.stringify(data)}`);
    return data;
  };
  await api('POST', '/tenants', { institution: 'Corrections School (synthetic data)', name: 'Dana Demo', email: email('owner'), password: PW, timezone: 'Asia/Kolkata' });
  const teacher = (await api('POST', '/users', { email: email('teacher'), name: 'Tara Teacher', password: PW, roles: ['teacher'] })).id;
  await api('POST', '/users', { email: email('finance'), name: 'Fina Finance', password: PW, roles: ['finance'] });
  const cls = (await api('POST', '/classes', { name: 'Class 1A' })).id;
  await api('POST', `/classes/${cls}/teachers`, { userId: teacher });
  const kid = (await api('POST', '/learners', { name: LONG, externalId: 'L-1' })).id;
  await api('POST', `/classes/${cls}/enrollments`, { learnerId: kid });
  const mum = (await api('POST', '/users', { email: email('mum'), name: 'Meera Parent', password: PW, roles: ['guardian'] })).id;
  await api('POST', `/learners/${kid}/guardians`, { email: email('mum') });
  const sib = (await api('POST', '/learners', { name: 'Ira Demo', externalId: 'L-2' })).id;
  await api('POST', `/learners/${sib}/guardians`, { email: email('mum') });
  await api('POST', `/learners/${sib}/portal-account`, { email: email('learner'), password: PW, guardianConsentUserId: mum });
  const year = (await api('POST', '/academic/years', { name: 'Year 2998', startsOn: '2998-04-01', endsOn: '2999-03-31' })).id;
  await api('POST', `/academic/years/${year}/status`, { status: 'active' });
  await api('POST', '/homework', { classId: cls, title: 'Raed chapter 1', dueOn: '2999-01-10' });
  await api('POST', '/fees/invoices', { learnerId: kid, description: 'Term 1 tuition', kind: 'tuition', amountMinor: 12345678, dueDate: '2999-01-01' });
  const inv = (await api('GET', '/fees/invoices')).invoices[0].id;
  await api('POST', `/fees/invoices/${inv}/payments/manual`, { method: 'cash', amountMinor: 1000, reference: 'R-1' });

  const signIn = async (who) => {
    const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
    await page.setViewport({ width, height: 800, isMobile: width < 600, hasTouch: width < 600 });
    await page.setExtraHTTPHeaders({ 'x-forwarded-for': ip() });
    page.on('pageerror', (e) => problems.push(`${width}: exception ${e.message}`));
    page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/') && !r.url().endsWith('/me')) problems.push(`${width}: ${r.status()} ${r.url().replace(BASE, '')}`); });
    await page.goto(BASE + '/app/', { waitUntil: 'networkidle2' });
    await page.type('input[name=email]', email(who)); await page.type('input[name=password]', PW); await page.click('form.auth-card button.btn');
    await page.waitForSelector('.shell'); await wait(400);
    return { page, ctx };
  };
  const open = async (page, path) => { await page.goto(BASE + path, { waitUntil: 'networkidle2' }); await page.waitForSelector('main h1'); await wait(500); };
  const text = (page) => page.evaluate(() => document.querySelector('main').innerText);
  // Click the visible button or summary with exactly this text or accessible name.
  const press = async (page, name, root = 'body') => {
    // On touch screens a dialog with a text box stays hidden until the keyboard would have opened.
    if (root === '.dlg') await page.waitForFunction(() => { const d = document.querySelector('.dlg'); return d && getComputedStyle(d).opacity === '1'; }, { timeout: 8000 });
    const h = await page.evaluateHandle((n, r) => [...document.querySelector(r).querySelectorAll('button, summary')].find((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === n && b.getClientRects().length), name, root);
    assert.ok(h.asElement(), `${width}: a "${name}" button`);
    await h.asElement().click(); await wait(700);
  };
  const fill = async (page, selector, value) => { await page.$eval(selector, (e) => { e.value = ''; }); await page.type(selector, value); };
  const fits = async (page, where) => {
    const wide = await page.evaluate(() => [...document.querySelectorAll('main select, main input, main .card')].filter((e) => !e.closest('.scroll') && e.getBoundingClientRect().right > document.documentElement.clientWidth + 1).map((e) => `${e.tagName} ${e.getAttribute('name')}`));
    assert.deepEqual(wide, [], `${width} ${where}: nothing wider than the screen`);
  };

  const { page, ctx } = await signIn('owner');

  // People: correct a name, then switch the account off.
  await open(page, '/app/people');
  await press(page, 'Edit Tara Teacher');
  await fill(page, '.edit-panel input[name=name]', 'Tara T. Menon');
  await press(page, 'Save changes');
  assert.match(await text(page), /Tara T\. Menon/, `${width}: the corrected name shows`);
  await press(page, 'Edit Tara T. Menon');
  await press(page, 'Switch off account');
  await press(page, 'Switch off', '.dlg');
  assert.match(await text(page), /Switched off/, `${width}: the account shows as switched off`);
  await fits(page, 'people');

  // Classes: rename.
  await open(page, '/app/classes');
  await press(page, 'Teachers and learners');
  await press(page, 'Rename class Class 1A');
  await fill(page, '.dlg input', 'Class 1B');
  await press(page, 'Save', '.dlg');
  assert.match(await text(page), /Class 1B/, `${width}: the class is renamed`);

  // A learner leaves and comes back.
  await open(page, `/app/learners/${kid}`);
  await press(page, 'Name, student ID and leaving');
  await press(page, 'Record as left');
  await fill(page, '.dlg input', 'Family moved away');
  await press(page, 'Record as left', '.dlg');
  let body = await text(page);
  assert.match(body, /This learner has left/, `${width}: marked as left`);
  assert.match(body, /Still to collect/, `${width}: and says what is owed`);
  await open(page, '/app/learners');
  assert.match(await text(page), /Learners who have left \(1\)/, `${width}: listed among leavers`);
  await open(page, `/app/learners/${kid}`);
  await press(page, 'Re-admit');
  assert.doesNotMatch(await text(page), /This learner has left/, `${width}: re-admitted`);

  // Homework: fix the typo, delete it, undo.
  await open(page, '/app/homework');
  await fits(page, 'homework');
  await press(page, 'Edit Raed chapter 1');
  await fill(page, 'form[aria-label="Edit Raed chapter 1"] input[name=title]', 'Read chapter 1');
  await press(page, 'Save changes', 'form[aria-label="Edit Raed chapter 1"]');
  assert.match(await text(page), /Read chapter 1/, `${width}: homework corrected`);
  await press(page, 'Delete Read chapter 1');
  await press(page, 'Delete', '.dlg');
  assert.doesNotMatch(await text(page), /Read chapter 1/, `${width}: homework deleted`);
  await page.click('.toast button.btn'); await wait(1200);
  assert.match(await text(page), /Read chapter 1/, `${width}: and put back with Undo`);

  // Fees: search finds the invoice; the amount stays on one line.
  await open(page, '/app/fees');
  await page.type('#iq', 'nobody at all'); await wait(300);
  assert.match(await text(page), /No invoices match/, `${width}: search narrows`);
  await fill(page, '#iq', 'venkata'); await wait(300);
  const lines = await page.$eval('td.num', (td) => { const r = document.createRange(); r.selectNodeContents(td); return r.getClientRects().length; });
  assert.equal(lines, 1, `${width}: the amount is on one line`);
  // Payment methods are words, not stored codes.
  await press(page, 'Payments');
  assert.match(await text(page), /Cash · /, `${width}: "Cash", not "cash"`);

  // Messages name the message, devices are named, the page heading comes first, and archiving asks in the app's own dialog.
  await open(page, '/app/messages');
  assert.doesNotMatch(await text(page), /homework_assigned/, `${width}: no internal codes`);
  await open(page, '/app/security');
  assert.match(await text(page), /Chrome on Linux|Chrome on \w+/, `${width}: a device name`);
  assert.doesNotMatch(await text(page), /Mozilla/, `${width}: no raw browser string`);
  await open(page, '/app/integrations');
  assert.ok((await text(page)).indexOf('Website and AI') < (await text(page)).indexOf('Get the website enquiry form'), `${width}: heading first`);
  await open(page, '/app/years');
  await press(page, 'Archive year');
  await page.waitForSelector('.dlg');
  await press(page, 'Cancel', '.dlg');
  const head = await page.evaluate(() => ({ title: document.querySelector('main h1').getBoundingClientRect().top, help: document.querySelector('.help-btn')?.getBoundingClientRect().bottom }));
  assert.ok(head.help === undefined || head.title < head.help, `${width}: the title is beside Help, not below it`);

  // Year end from the screens: next year gets the same classes, every class is mapped, preview, commit.
  await api('POST', `/classes/${cls}/enrollments`, { learnerId: kid });
  const next = (await api('POST', '/academic/years', { name: 'Year 2999', startsOn: '2999-04-01', endsOn: '3000-03-31' })).id;
  await open(page, '/app/years');
  await press(page, 'Roll over to next year');
  const pick = async (label, value) => {
    const found = await page.evaluate((l, v) => { const s = [...document.querySelectorAll('main select')].find((e) => e.getAttribute('aria-label') === l || e.closest('label')?.firstChild?.textContent.trim() === l); if (!s) return false; const o = [...s.options].find((x) => x.value === v || x.text === v); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })); return true; }, label, value);
    assert.ok(found, `${width}: a "${label}" choice`); await wait(300);
  };
  await pick('From', year); await pick('To', next);
  await press(page, 'Make the same classes in it');
  await pick('Destination for Class 1B', 'Class 1B');
  await press(page, 'Preview (changes nothing)');
  assert.match(await text(page), /1 promoted/, `${width}: the preview counts the move`);
  await press(page, 'Commit rollover');
  assert.match(await text(page), /Rollover done/, `${width}: committed`);
  await fits(page, 'years');
  const after = (await api('GET', `/learners/${kid}/360`)).classes;
  assert.ok(after.some((c) => c.year === 'Year 2999'), `${width}: the learner is in the new year's class`);

  // The Today page does not jump: a setup banner that arrives late used to push the whole dashboard down.
  await page.setRequestInterception(true);
  const slow = (r) => r.url().includes('/setup/status') ? setTimeout(() => r.continue(), 900) : r.continue();
  page.on('request', slow);
  await page.evaluateOnNewDocument(() => { window.__shift = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__shift += e.value; }).observe({ type: 'layout-shift', buffered: true }); });
  await open(page, '/app/'); await wait(1500);
  const shift = await page.evaluate(() => window.__shift);
  assert.ok(shift < 0.05, `${width}: the Today page shifted by ${shift.toFixed(3)}`);
  page.off('request', slow); await page.setRequestInterception(false);

  // A disabled button is still readable.
  await open(page, '/app/imports');
  assert.equal(await page.$eval('main button:disabled', (b) => getComputedStyle(b).opacity), '1', `${width}: disabled buttons are not faded out`);

  // Offline, a save says it was not saved.
  await open(page, `/app/learners/${kid}`);
  await press(page, 'Name, student ID and leaving');
  await page.setOfflineMode(true);
  await press(page, 'Save changes');
  assert.match(await text(page), /was not saved/, `${width}: says nothing was saved`);
  await page.setOfflineMode(false);

  // Module tables sort by any column, by mouse or keyboard, and "Room 2" comes before "Room 10".
  for (const name of ['Box 10', 'Box 2']) await api('POST', '/inventory/items', { name });
  await open(page, '/app/inventory');
  const firstColumn = () => page.$$eval('main table tbody tr > :first-child', (c) => c.map((x) => x.textContent).filter((v) => v.startsWith('Box')));
  const header = async () => (await page.$$('main table th'))[0];
  await (await header()).click(); await wait(300);
  assert.deepEqual(await firstColumn(), ['Box 2', 'Box 10'], `${width}: sorted A to Z`);
  await (await header()).focus(); await page.keyboard.press('Enter'); await wait(300);
  assert.deepEqual(await firstColumn(), ['Box 10', 'Box 2'], `${width}: and back again from the keyboard`);
  await fits(page, 'inventory');

  // Half-typed work is not thrown away by a menu tap, and a saved form does not nag.
  const dialog = () => page.$('.dlg');
  const nav = async () => { await page.$$eval('a[href="/app/learners"]', (l) => l[0].click()); await wait(700); };
  await page.type('main form input[name=name]', 'Half typed');
  await nav();
  assert.ok(await dialog(), `${width}: asks before leaving`);
  await press(page, 'Cancel', '.dlg');
  assert.equal(await page.$eval('main form input[name=name]', (e) => e.value), 'Half typed', `${width}: still there`);
  await press(page, 'Add item', 'main form');
  await nav();
  assert.equal(await dialog(), null, `${width}: nothing to ask after saving`);
  assert.match(page.url(), /\/app\/learners$/, `${width}: left`);
  await ctx.close();

  // A learner's module list does not claim a failed search.
  const l = await signIn('learner');
  await open(l.page, '/app/modules');
  assert.doesNotMatch(await text(l.page), /No module matches/, `${width}: no false "no match"`);
  await l.ctx.close();

  // Finance sees fee slips without a failed request.
  const f = await signIn('finance');
  await open(f.page, '/app/fee-slips');
  assert.doesNotMatch(await text(f.page), /could not be loaded/, `${width}: fee slips load for finance`);
  await f.ctx.close();
}
await browser.close();
assert.deepEqual(problems, [], 'no exceptions or failed requests');
console.log('PASS corrections: people, classes, leavers, homework, fee search and fee slips at 375 and 1440');
