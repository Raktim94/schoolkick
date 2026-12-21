// When the server fails or the network is gone, no screen may pretend there is nothing to show. Every screen must tell the person
// that something could not be loaded, say their data is safe, offer Try again, and recover when the server comes back.
// Seeds one school through the API (synthetic data). Needs the app running (BASE) and Chrome (CHROME). Run: node e2e/errors.mjs
import puppeteer from 'puppeteer-core';

const BASE = process.env.BASE ?? 'http://localhost:3847';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const PW = 'demo-password-123', run = Date.now().toString(36), email = (n) => `${n}.${run}@demo.example`;
let cookie = '';
const api = async (method, path, body) => {
  const r = await fetch(BASE + '/api/v1' + path, { method, headers: { 'x-requested-with': 'schoolkick', 'x-forwarded-for': `10.6.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}`, ...(cookie && { cookie }), ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(data)}`);
  return data;
};
await api('POST', '/tenants', { institution: 'Errors Demo School (synthetic data)', name: 'Dana Demo', email: email('owner'), password: PW, timezone: 'Asia/Kolkata' });
for (const [n, role] of [['teacher', 'teacher'], ['finance', 'finance'], ['guardian', 'guardian']]) await api('POST', '/users', { email: email(n), name: n, password: PW, roles: [role] });
const ROUTES = { owner: ['/app/', '/app/learners', '/app/classes', '/app/fees', '/app/marks', '/app/exams', '/app/reports', '/app/playbooks'], teacher: ['/app/', '/app/marks'], guardian: ['/app/', '/app/fees', '/app/report-cards', '/app/exams'], finance: ['/app/', '/app/reconciliation'] };

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const problems = [];
for (const mode of ['server-500', 'offline']) for (const [role, routes] of Object.entries(ROUTES)) {
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
  await page.setViewport({ width: 375, height: 800 });
  await page.goto(BASE + '/app/', { waitUntil: 'networkidle2' });
  await page.type('input[name=email]', role === 'owner' ? email('owner') : email(role)); await page.type('input[name=password]', PW);
  await page.click('form.auth-card button.btn'); await page.waitForSelector('.shell'); await new Promise((r) => setTimeout(r, 600));
  let broken = true;
  await page.setRequestInterception(true);
  page.on('request', (r) => {
    const u = r.url();
    if (broken && mode === 'server-500' && u.includes('/api/v1/') && !/\/(session|auth\/)/.test(u)) r.respond({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"Internal error"}}' });
    else if (broken && mode === 'offline' && u.includes('/api/v1/') && !/\/(session|auth\/)/.test(u)) r.abort('internetdisconnected');
    else r.continue();
  });
  for (const route of routes) {
    await page.goto(BASE + route, { waitUntil: 'networkidle2' }); await new Promise((r) => setTimeout(r, 500));
    const s = await page.evaluate(() => {
      const m = document.querySelector('main');
      return { alert: !!m.querySelector('p.status.error[role=alert] button'), lies: [...m.querySelectorAll('.empty')].filter((e) => !/could not be loaded/.test(e.innerText)).map((e) => e.innerText.slice(0, 40)), junk: /undefined|\[object|NaN|at .*\.tsx?:\d+/.test(m.innerText), blank: m.innerText.trim().length < 15 };
    });
    const where = `${mode} ${role} ${route}`;
    if (!s.alert) problems.push(`${where}: no "could not be loaded" alert with Try again`);
    for (const l of s.lies) problems.push(`${where}: shows an empty state as if there were no data: "${l}"`);
    if (s.junk) problems.push(`${where}: raw error text on the page`);
    if (s.blank) problems.push(`${where}: blank page`);
  }
  // Recovery: bring the server back, press Try again, the alert goes away.
  broken = false;
  await page.click('main p.status.error[role=alert] button').catch(() => {}); await new Promise((r) => setTimeout(r, 1200));
  if (await page.$('main p.status.error[role=alert] button')) problems.push(`${mode} ${role}: the alert is still there after the server came back and Try again was pressed`);
  await ctx.close();
}
await browser.close();
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log('error states e2e ok');
