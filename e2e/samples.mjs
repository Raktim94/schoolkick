// Runs the documented PHP and WordPress samples against a live server (BASE). Skips quietly when php is not installed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const BASE = process.env.BASE ?? 'http://localhost:3847', run = Date.now().toString(36), PW = 'sample-password-123';
if (spawnSync('php', ['-v']).status !== 0) { console.log('php is not installed here: PHP and WordPress samples skipped'); process.exit(0); }
let cookie = '';
const api = async (path, body) => {
  const r = await fetch(BASE + '/api/v1' + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'schoolkick', cookie }, body: JSON.stringify(body) });
  cookie = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ') || cookie;
  return { s: r.status, d: await r.json().catch(() => null) };
};
assert.equal((await api('/tenants', { institution: `Samples ${run}`, name: 'Owner', email: `o.${run}@samples.example`, password: PW, timezone: 'Asia/Kolkata' })).s, 201);
const teacher = `tia.${run}@samples.example`;
assert.equal((await api('/users', { email: teacher, name: 'Tia Teacher', password: PW, roles: ['teacher'] })).s, 201);
const key = (await api('/api-keys', { name: 'samples', scopes: ['people:write', 'people:read', 'auth:login'] })).d.secret;
for (const f of ['docs/samples/php/schoolkick.php', 'docs/samples/php/check.php', 'docs/samples/wordpress/schoolkick-sso.php']) assert.equal(spawnSync('php', ['-l', f], { encoding: 'utf8' }).status, 0, `${f} has no syntax errors`);
const r = spawnSync('php', ['docs/samples/php/check.php'], { encoding: 'utf8', env: { ...process.env, BASE, KEY: key, TEACHER_EMAIL: teacher, PASSWORD: PW } });
console.log(r.stdout + r.stderr);
assert.equal(r.status, 0, 'the PHP and WordPress samples pass');
console.log('samples e2e passed');
