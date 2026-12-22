// Unsaved typing survives Back and tab switches, and the help panel plays its video. Needs the app running (BASE) and Chrome (CHROME).
// Run: node e2e/guards.mjs
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const PW = 'demo-password-123', run = Date.now().toString(36), mail = `owner.${run}@demo.example`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const signup = await fetch(BASE + '/api/v1/tenants', { method: 'POST', headers: { 'x-requested-with': 'schoolkick', 'content-type': 'application/json', 'x-forwarded-for': `10.9.${Math.random() * 250 | 0}.7` },
  body: JSON.stringify({ institution: 'Guard School (synthetic data)', name: 'Dana Demo', email: mail, password: PW, timezone: 'Asia/Kolkata' }) });
assert.ok(signup.ok, 'signup');
const cookie = signup.headers.get('set-cookie').split(';')[0];

// Byte ranges: Safari will not play a video without them.
const part = await fetch(BASE + '/app/help/1-add-a-student.mp4', { headers: { range: 'bytes=0-99' } });
assert.equal(part.status, 206);
assert.equal((await part.arrayBuffer()).byteLength, 100);
assert.match(part.headers.get('content-range'), /^bytes 0-99\/\d+$/);

const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage(), errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.setViewport({ width: 1440, height: 900 });
const [name, value] = cookie.split('=');
await page.setCookie({ name, value, url: BASE });
const dialog = () => page.waitForSelector('[role="alertdialog"], [role="dialog"]', { visible: true, timeout: 5000 });
const press = (label) => page.evaluate((l) => [...document.querySelectorAll('[role="alertdialog"] button, [role="dialog"] button')].find((b) => b.textContent.trim() === l).click(), label);
const path = () => page.evaluate(() => location.pathname);
const go = async (to) => { await page.evaluate((h) => document.querySelector(`a[href="${h}"]`).click(), to); await wait(500); };

// Back button over typed text.
await page.goto(BASE + '/app/', { waitUntil: 'networkidle0' });
await go('/app/teaching');
await go('/app/classes');
await page.waitForSelector('main form input:not([type=hidden]):not([type=search])', { visible: true });
await page.type('main form input:not([type=hidden]):not([type=search])', 'Half typed');
await page.evaluate(() => history.back()); await dialog();
assert.equal(await path(), '/app/classes', 'Back is held while asking');
await press('Cancel'); await wait(300);
assert.equal(await page.$eval('main form input:not([type=hidden]):not([type=search])', (i) => i.value), 'Half typed');
await page.evaluate(() => history.back()); await dialog(); await press('Leave'); await wait(700);
assert.equal(await path(), '/app/teaching', 'Leave goes back');

// A tab inside a screen.
await page.goto(BASE + '/app/welfare', { waitUntil: 'networkidle0' });
await page.waitForSelector('main form textarea', { visible: true });
await page.type('main form textarea', 'Half typed');
const tab = (i) => page.$$eval('[role="tab"]', (t, n) => t[n].click(), i);
const selected = () => page.$$eval('[role="tab"]', (t) => t.findIndex((x) => x.getAttribute('aria-selected') === 'true'));
await tab(1); await dialog(); await press('Cancel'); await wait(300);
assert.equal(await selected(), 0);
await tab(1); await dialog(); await press('Leave'); await wait(300);
assert.equal(await selected(), 1);

// Help video.
await page.goto(BASE + '/app/learners', { waitUntil: 'networkidle0' });
await page.waitForSelector('.help-btn', { visible: true });
await page.click('.help-btn');
await page.waitForSelector('video.help-video');
assert.ok(await page.waitForFunction(() => document.querySelector('video.help-video').readyState >= 1, { timeout: 10000 }), 'video metadata loads');

await browser.close();
assert.deepEqual(errors, []);
console.log('guards ok');
