// Drives the guided setup like a school administrator would: classes, a teacher, students with parents, then the website/agent connection,
// and finally checks that a teacher and a parent land in the right place. Needs the app running (BASE) and Chrome (CHROME).
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const run = Date.now().toString(36), PW = 'demo-password-123', owner = `owner.${run}@setup.example`;
const problems = [];
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const page = await (await browser.createBrowserContext()).newPage();
await page.setViewport({ width: 1280, height: 900 });
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
page.on('pageerror', (e) => problems.push(`exception: ${e.message}`));
const click = async (text, sel = 'button, a.btn') => { const h = await page.evaluateHandle((t, s) => [...document.querySelectorAll(s)].find((e) => (s === '.step-head' ? e.textContent.includes(t) : e.textContent.trim().startsWith(t)) && !e.disabled), text, sel); assert.ok(h.asElement(), `no ${text}`); await h.asElement().click(); };
const paste = async (sel, text) => { await page.$eval(sel, (el, v) => { const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }, text); };
const see = (text, ms = 8000) => page.waitForFunction((t) => document.body.innerText.includes(t), { timeout: ms }, text).catch(async (e) => { await page.screenshot({ path: '/tmp/setup-fail.png' }); console.error('waiting for:', text, '\n', (await page.evaluate(() => document.body.innerText)).slice(0, 900), problems); throw e; });

await page.goto(BASE + '/app/', { waitUntil: 'networkidle0' });
await click('Create institution', 'button');
await page.type('input[name=institution]', `Setup Demo ${run}`); await page.type('input[name=name]', 'Sam Setup');
await page.type('input[name=email]', owner); await page.type('input[name=password]', PW);
await Promise.all([page.waitForSelector('.shell'), page.click('form.auth-card button.btn')]);

// The overview of an empty school points at the guide, and the menu is short.
await see('Set up your school');
await click('Set up your school', 'a.btn'); await see('Five short steps');
const menu = await page.$$eval('aside.side nav a', (a) => a.map((x) => x.innerText.trim()));
assert.ok(menu.length <= 7, `the menu has at most seven entries (${menu.length}: ${menu.join(', ')})`);
assert.ok(menu.includes('Teaching') && menu.includes('Admin'), 'job-based entries are in the menu');

// 1. classes, typed one per line
await paste('.step.open textarea', 'Class 6A\nClass 6B'); await click('Check'); await see('2 rows look good'); await click('Import 2 rows'); await see('2 classes ready');
// 2. a teacher with her classes
await page.waitForSelector('.step.open textarea'); await paste('.step.open textarea', `name,email,role,classes\nTara Teacher,tara.${run}@setup.example,teacher,Class 6A;Class 6B`);
await click('Check'); await see('1 row looks good'); await click('Import 1 row'); await see('1 teacher, all have classes');
// 3. students with parents; a bad row first
await page.waitForSelector('.step.open textarea'); await paste('.step.open textarea', `name,external_id,class,guardian_name,guardian_email\nAsha Rao,S1,Class 6A,Meera Rao,meera.${run}@setup.example\nB,S2,Class 6A,,`);
await click('Check'); await see('1 problem in 2 rows');
await paste('.step.open textarea', `name,external_id,class,guardian_name,guardian_email\nAsha Rao,S1,Class 6A,Meera Rao,meera.${run}@setup.example\nBen Roy,S2,Class 6B,Ravi Roy,ravi.${run}@setup.example\nCara Das,S3,Class 6B,,`);
await click('Check'); await see('This will add 2 new parent accounts'); await click('Import 3 rows'); await see('3 students, all in a class');
// 4. the parent step names who is missing
await see('1 student without a parent linked');
await paste('.step.open textarea', `student_id,guardian_email,guardian_name\nS3,cara.mum.${run}@setup.example,Cara Mum`); await click('Check'); await see('1 row looks good'); await click('Import 1 row'); await see('3 parents linked');
await see('4 of 5 done'); // the invitation step stays open until people are invited
await see('cannot send email yet');   // the next unfinished step opens by itself
// nobody has email here, so the owner prints a QR sign-in sheet: one single-use link per person who has not chosen a password
await see('Not invited yet'); await click('Print a QR sign-in sheet for everyone', 'button'); await see('Each person scans their own code');
await page.waitForFunction(() => document.querySelectorAll('.sheet img.qr').length >= 4, { timeout: 8000 });
await click('Close', 'button'); await see('Not invited yet');
await page.screenshot({ path: '/tmp/setup-done.png' });

// 5. connect a website and an AI assistant
await page.goto(BASE + '/app/integrations', { waitUntil: 'networkidle0' });
await click('Create a website key', 'button'); await see('/api/v1/public/auth/login');
const siteKey = await page.$eval('.connect-card code.secret', (e) => e.textContent);
await click('Create an assistant key', 'button'); await see('claude mcp add');
const agentKey = (await page.$$eval('.connect-card code.secret', (e) => e.map((x) => x.textContent)))[1] ?? await page.evaluate(() => document.body.innerText.match(/sk_[\w-]{20,}/g).pop());
assert.match(siteKey, /^sk_/);

// the keys work from outside the browser
const j = async (path, key, body) => { const r = await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { s: r.status, d: await r.json().catch(() => null) }; };
assert.equal((await j('/api/v1/public/classes', siteKey)).d.classes.length, 2);
// a teacher and a parent arrive from the website through one-time links and land on the right page
const landing = async (email, expect) => {
  const l = await j('/api/v1/public/sso/link', siteKey, { email }); assert.equal(l.s, 200, JSON.stringify(l.d));
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport({ width: 375, height: 800 });
  p.on('pageerror', (e) => problems.push(`exception: ${e.message}`));
  await p.goto(l.d.appUrl, { waitUntil: 'networkidle0' });
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);   // the link is used only when Continue is pressed
  await p.waitForFunction((t) => document.body.innerText.includes(t), { timeout: 8000 }, expect);
  assert.ok(new URL(p.url()).pathname.startsWith('/app'), p.url());
  const other = await (await browser.createBrowserContext()).newPage();           // a used link signs nobody in, even in another browser
  await other.goto(l.d.appUrl, { waitUntil: 'networkidle0' });
  await other.waitForSelector('input[name=email]', { timeout: 8000 });
  await other.close();
  await ctx.close();
};
await landing(`tara.${run}@setup.example`, 'Take attendance');
await landing(`meera.${run}@setup.example`, 'Asha Rao');
assert.equal((await j('/api/v1/public/sso/link', siteKey, { email: owner })).s, 403);

// the assistant bridge speaks MCP over standard input and output
const bridge = spawn('node', ['mcp/schoolkick-mcp.mjs'], { env: { ...process.env, SCHOOLKICK_URL: BASE, SCHOOLKICK_API_KEY: agentKey }, stdio: ['pipe', 'pipe', 'inherit'] });
const lines = []; let buf = ''; bridge.stdout.on('data', (d) => { buf += d; let n; while ((n = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, n))); buf = buf.slice(n + 1); } });
const ask = async (id, method, params) => { bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); for (let i = 0; i < 100 && !lines.some((l) => l.id === id); i++) await new Promise((r) => setTimeout(r, 50)); return lines.find((l) => l.id === id); };
assert.equal((await ask(1, 'initialize', { protocolVersion: '2025-06-18' })).result.serverInfo.name, 'schoolkick');
assert.ok((await ask(2, 'tools/list')).result.tools.some((t) => t.name === 'import_csv'));
const who = await ask(3, 'tools/call', { name: 'list_students' }); assert.match(who.result.content[0].text, /Asha Rao/);
const add = await ask(4, 'tools/call', { name: 'add_classes', arguments: { rows: [{ name: 'Class 7A' }] } }); assert.ok(!add.result.isError, add.result.content[0].text);
bridge.stdin.end();

await page.goto(BASE + '/app/classes', { waitUntil: 'networkidle0' }); await see('Class 7A');
await browser.close();
assert.deepEqual(problems, [], problems.join('\n'));
console.log('setup e2e passed');
