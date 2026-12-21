// Destructive actions are forgiving: removing something shows what was removed and offers Undo for about ten seconds; the owner's recycle bin
// puts things back exactly or deletes them for good only after typing the name; the irreversible erase needs a typed confirmation.
// Seeds one school through the API (synthetic data). Needs the app running (BASE) and Chrome (CHROME). Run: node e2e/safety.mjs
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const PW = 'demo-password-123', run = Date.now().toString(36), email = (n) => `${n}.${run}@demo.example`;
let cookie = '';
const api = async (method, path, body) => {
  const r = await fetch(BASE + '/api/v1' + path, { method, headers: { 'x-requested-with': 'schoolkick', 'x-forwarded-for': `10.7.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}`, ...(cookie && { cookie }), ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const data = await r.json().catch(() => null);
  assert.ok(r.ok, `${method} ${path} -> ${r.status} ${JSON.stringify(data)}`);
  return data;
};
await api('POST', '/tenants', { institution: 'Safety Demo School (synthetic data)', name: 'Dana Demo', email: email('owner'), password: PW, timezone: 'Asia/Kolkata' });

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const problems = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (page) => page.evaluate(() => document.querySelector('main')?.innerText ?? '');
for (const width of [375, 1440]) {
  await api('POST', '/events', { title: 'Sports day', startsOn: '2999-01-10', endsOn: '2999-01-10' });
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
  await page.setViewport({ width, height: 800, isMobile: width < 600, hasTouch: width < 600 });
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.6.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}` });
  page.on('pageerror', (e) => problems.push(`${width}: exception ${e.message}`));
  await page.goto(BASE + '/app/', { waitUntil: 'networkidle2' });
  await page.type('input[name=email]', email('owner')); await page.type('input[name=password]', PW); await page.click('form.auth-card button.btn');
  await page.waitForSelector('.shell'); await wait(500);

  // Removing an event: no "are you sure", an Undo toast that names it, and Undo puts it back.
  await page.goto(BASE + '/app/events', { waitUntil: 'networkidle2' }); await wait(500);
  assert.ok((await text(page)).includes('Sports day'), `${width}: the event is listed`);
  const removeBtn = await page.evaluateHandle(() => { const li = [...document.querySelectorAll('main li, main tr')].find((e) => e.innerText.includes('Sports day')); return [...li.querySelectorAll('button')].find((b) => /remove/i.test(b.innerText)); });
  assert.ok(removeBtn.asElement(), `${width}: a Remove button on the event`);
  await removeBtn.asElement().click(); await wait(800);
  const toast = await page.evaluate(() => document.querySelector('.toast')?.innerText ?? '');
  assert.ok(/Sports day/.test(toast) && /removed/i.test(toast) && /Undo/.test(toast), `${width}: the toast says what was removed and offers Undo: "${toast}"`);
  assert.ok(!(await text(page)).includes('Sports day'), `${width}: the event is gone from the list`);
  const undoBox = await page.$eval('.toast button.btn', (b) => { const r = b.getBoundingClientRect(); return { w: r.width, h: r.height }; });
  assert.ok(undoBox.h >= 44 || width > 600, `${width}: the Undo button is a comfortable target (${undoBox.h}px)`);
  await page.click('.toast button.btn'); await wait(1200);
  assert.ok((await text(page)).includes('Sports day'), `${width}: Undo put the event back`);
  await wait(300);
  assert.ok(/Put back/.test(await page.evaluate(() => document.querySelector('.toast')?.innerText ?? '')), `${width}: and said so`);

  // Remove again and leave it for the owner's recycle bin.
  const again = await page.evaluateHandle(() => { const li = [...document.querySelectorAll('main li, main tr')].find((e) => e.innerText.includes('Sports day')); return [...li.querySelectorAll('button')].find((b) => /remove/i.test(b.innerText)); });
  await again.asElement().click(); await wait(800);
  await page.goto(BASE + '/app/recycle', { waitUntil: 'networkidle2' }); await wait(500);
  const bin = await text(page);
  assert.ok(/Recycle bin/.test(bin) && /Sports day/.test(bin) && /removed by/i.test(bin), `${width}: the recycle bin lists it with who removed it`);
  // delete for good needs the name typed
  await page.evaluate(() => [...document.querySelectorAll('main button')].find((b) => /Delete for good/i.test(b.innerText)).click()); await wait(300);
  const disabled = await page.$eval('.purge button.btn', (b) => b.disabled);
  assert.equal(disabled, true, `${width}: the delete button stays off until the name is typed`);
  await page.type('.purge input', 'Sports day (2999-01-10)'); await wait(200);
  assert.equal(await page.$eval('.purge button.btn', (b) => b.disabled), false, `${width}: and turns on when it matches`);
  await page.click('.purge button.btn'); await wait(1000);
  assert.ok(!(await text(page)).includes('Sports day'), `${width}: it is gone for good`);
  await ctx.close();
}

// The irreversible erase needs ERASE typed.
{
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.5.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}` });
  await page.goto(BASE + '/app/', { waitUntil: 'networkidle2' });
  await page.type('input[name=email]', email('owner')); await page.type('input[name=password]', PW); await page.click('form.auth-card button.btn'); await page.waitForSelector('.shell'); await wait(500);
  await page.goto(BASE + '/app/data-rights', { waitUntil: 'networkidle2' }); await wait(500);
  await page.evaluate(() => [...document.querySelectorAll('main button')].find((b) => /^Erase now$/.test(b.innerText.trim())).click()); await wait(300);
  const t = await text(page);
  assert.ok(/Type ERASE to confirm/.test(t) && /cannot be undone/.test(t), 'the erase says exactly what it does and asks for a typed word');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('main form button.btn')].find((b) => /Erase for good/.test(b.innerText)).disabled), true);
  await ctx.close();
}
await browser.close();
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log('safety e2e ok');
