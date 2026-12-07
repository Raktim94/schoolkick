import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });
const A = '/api/v1';
async function school(name: string) {
  const o = client(env.app);
  await o.post(`${A}/tenants`, { institution: name, name: 'Owner', email: `o@${name}.test`, password: PW, timezone: 'Asia/Kolkata' });
  return o;
}
const call = async (key: string, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
  const res = await env.app.request(`http://localhost${A}${path}`, { method, headers: { authorization: `Bearer ${key}`, host: 'localhost', ...(typeof body === 'string' ? { 'content-type': 'text/csv' } : { 'content-type': 'application/json' }), ...extra }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) as any, headers: res.headers };
};
const key = async (o: ReturnType<typeof client>, scopes: string[]) => (await o.post(`${A}/api-keys`, { name: `k-${scopes.join('-')}`.slice(0, 70), scopes })).data.secret as string;

describe('website API', () => {
  it('adds students, parents and classes by JSON or CSV, all or nothing, within a key’s scopes', async () => {
    const o = await school('pub1');
    const w = await key(o, ['people:write', 'people:read', 'imports:write', 'attendance:read']);
    const bad = await call(w, 'POST', '/public/learners', { rows: [{ name: 'Asha Rao', externalId: 'A1', classes: ['6A'], guardians: [{ email: 'meera@pub1.test', name: 'Meera' }] }, { name: 'X' }] });
    assert.equal(bad.status, 400);
    assert.equal(bad.data.error.code, 'invalid_rows');
    assert.equal((await env.db.query(`select count(*)::int n from learners`)).rows[0].n, 0, 'nothing is created when one row is wrong');
    const dry = await call(w, 'POST', '/public/learners?dryRun=1', { name: 'Asha Rao', externalId: 'A1', classes: ['6A'], guardianEmail: 'meera@pub1.test' });
    assert.equal(dry.data.dryRun, true);
    const ok = await call(w, 'POST', '/public/learners', { rows: [{ name: 'Asha Rao', externalId: 'A1', classes: ['6A'], guardians: [{ email: 'meera@pub1.test', name: 'Meera Rao' }] }, { name: 'Ben Roy', externalId: 'A2', class: '6A' }] });
    assert.equal(ok.status, 201);
    assert.equal(ok.data.newAccounts.length, 1);
    const cls = (await call(w, 'GET', '/public/classes')).data.classes;
    assert.equal(cls.length, 1); assert.equal(cls[0].learners, 2);
    const link = await call(w, 'POST', '/public/links', { studentId: 'A2', guardianEmail: 'meera@pub1.test' });
    assert.equal(link.status, 201);
    const gs = (await call(w, 'GET', '/public/guardians')).data.guardians;
    assert.deepEqual(gs[0].studentIds, ['A1', 'A2']);
    const csv = await call(w, 'POST', '/public/imports?kind=enrolments', 'student_id,class\nA1,6B\nA2,6B');
    assert.equal(csv.status, 201);
    assert.equal((await call(w, 'GET', '/public/classes')).data.classes.length, 2);
    assert.equal((await call(w, 'POST', '/public/staff', { name: 'Mr Rao', email: 'rao@pub1.test' })).status, 403, 'staff needs the admin scope');
    assert.equal((await call(w, 'POST', '/public/imports?kind=staff', 'name,email\nA B,ab@pub1.test')).status, 403);
    assert.equal((await call(w, 'GET', '/public/attendance')).status, 200);
    const reader = await key(o, ['people:read']);
    assert.equal((await call(reader, 'POST', '/public/classes', { name: 'Z' })).status, 403);
    assert.equal((await call(reader, 'GET', '/public/key')).data.school.name, 'pub1');
    const other = await school('pub2'), ok2 = await key(other, ['people:read']);
    assert.equal((await call(ok2, 'GET', '/public/classes')).data.classes.length, 0, 'schools stay apart');
  });

  it('checks a password for a website and signs the person into the app with a one-time link', async () => {
    const o = await school('pub3');
    await o.post(`${A}/users`, { email: 'teach@pub3.test', name: 'Tia Teacher', password: PW, roles: ['teacher'] });
    const login = await key(o, ['auth:login']), sso = await key(o, ['sso:issue']);
    assert.equal((await call(login, 'POST', '/public/auth/login', { email: 'teach@pub3.test', password: 'wrong wrong wrong' })).status, 401);
    const ok = await call(login, 'POST', '/public/auth/login', { email: 'teach@pub3.test', password: PW, next: '/' });
    assert.equal(ok.data.user.roles[0], 'teacher');
    const url = new URL(ok.data.appUrl);
    const open = () => env.app.request(`http://localhost${url.pathname}${url.search}`, { headers: { host: 'localhost' } });
    const press = (page: string) => {
      const f = (n: string) => new RegExp(`name="${n}" value="([^"]*)"`).exec(page)![1]!;
      return env.app.request('http://localhost/api/v1/sso/consume', { method: 'POST', headers: { host: 'localhost', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: f('token'), next: f('next') }).toString() });
    };
    // a scanner or link preview that only fetches the link must not use it up, however many times it does so
    const page1 = await open(), html = await page1.text();
    assert.equal(page1.status, 200); assert.match(html, /Continue/); assert.equal(page1.headers.get('set-cookie'), null);
    assert.equal((await open()).status, 200, 'fetching twice still leaves the link usable');
    const go = await press(html);
    assert.equal(go.status, 303);
    assert.equal(go.headers.get('location'), '/app/');
    const cookie = go.headers.get('set-cookie')!.split(';')[0]!;
    const me = await env.app.request('http://localhost/api/v1/session', { headers: { cookie, host: 'localhost' } });
    assert.equal(((await me.json()) as any).me.name, 'Tia Teacher');
    const again = await open();
    assert.equal(again.headers.get('location'), '/app/?sso=expired', 'a link works once');
    assert.equal((await press(html)).headers.get('location'), '/app/?sso=expired');
    assert.equal(again.headers.get('set-cookie'), null);
    // vouching for someone without a password
    const s = await call(sso, 'POST', '/public/sso/link', { email: 'teach@pub3.test', next: '/timetable' });
    assert.ok(new URL(s.data.appUrl).searchParams.get('next') === '/timetable');
    assert.equal((await call(sso, 'POST', '/public/sso/link', { email: 'o@pub3.test' })).status, 403, 'an administrator cannot be opened without the admin scope');
    assert.equal((await call(sso, 'POST', '/public/sso/link', { email: 'nobody@pub3.test' })).status, 404);
    assert.equal((await call(login, 'POST', '/public/sso/link', { email: 'teach@pub3.test' })).status, 403, 'wrong scope');
    await env.db.query(`update sso_tokens set expires_at = now() - interval '1 minute'`);
    const u2 = new URL(s.data.appUrl);
    assert.equal((await env.app.request(`http://localhost${u2.pathname}${u2.search}`, { headers: { host: 'localhost' } })).headers.get('location'), '/app/?sso=expired', 'an expired link is not offered');
    // an open redirect is not possible
    const evil = await call(sso, 'POST', '/public/sso/link', { email: 'teach@pub3.test', next: '//evil.example' });
    assert.equal(new URL(evil.data.appUrl).searchParams.get('next'), null);
  });

  it('lets an admin key run the whole school as an agent, but never mint keys or change sign-in security', async () => {
    const o = await school('pub4');
    const admin = await key(o, ['admin']);
    const made = await call(admin, 'POST', '/classes', { name: 'Agent class' });            // no CSRF header, no cookie
    assert.equal(made.status, 201);
    assert.equal((await call(admin, 'GET', '/classes')).data.classes[0].name, 'Agent class');
    assert.equal((await call(admin, 'POST', '/public/staff', { name: 'Mr Rao', email: 'rao@pub4.test', classes: ['Agent class'] })).status, 201);
    assert.equal((await call(admin, 'GET', '/users')).data.users.length, 2);
    assert.equal((await call(admin, 'GET', '/api-keys')).status, 403);
    assert.equal((await call(admin, 'POST', '/api-keys', { name: 'More', scopes: ['admin'] })).status, 403);
    assert.equal((await call(admin, 'POST', '/auth/password/change', { current: PW, next: 'a new long password' })).status, 403);
    const plain = await key(o, ['people:read']);
    assert.equal((await call(plain, 'GET', '/classes')).status, 401, 'a narrow key cannot use signed-in routes');
    const audit = (await env.db.query(`select count(*)::int n from audit_events where meta ? 'apiKey'`)).rows[0].n;
    assert.ok(audit >= 1, 'agent changes are in the audit log');
    // the browser still needs its CSRF header when it uses a cookie
    const noCsrf = await env.app.request('http://localhost/api/v1/classes', { method: 'POST', headers: { host: 'localhost', cookie: 'schoolkick_session=x', 'content-type': 'application/json', authorization: `Bearer ${admin}` }, body: '{"name":"x"}' });
    assert.equal(noCsrf.status, 403);
    // demoting the creator stops the key
    await env.db.query(`update users set roles = '{registrar}' where email = 'o@pub4.test'`);
    assert.equal((await call(admin, 'GET', '/classes')).status, 401);
  });
});

describe('MCP server', () => {
  const rpc = async (k: string | null, body: unknown) => {
    const res = await env.app.request('http://localhost/mcp', { method: 'POST', headers: { host: 'localhost', 'content-type': 'application/json', ...(k ? { authorization: `Bearer ${k}` } : {}) }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json().catch(() => null) as any };
  };
  const tool = async (k: string, name: string, args: unknown = {}) => { const r = await rpc(k, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }); return { ...r.data.result, text: r.data.result.content[0].text as string }; };
  it('speaks MCP, needs a key, and gives an agent exactly the reach of that key', async () => {
    const o = await school('mcp1');
    assert.equal((await rpc(null, { jsonrpc: '2.0', id: 1, method: 'initialize' })).status, 401);
    const admin = await key(o, ['admin']);
    const init = await rpc(admin, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
    assert.equal(init.data.result.serverInfo.name, 'schoolkick');
    assert.equal((await rpc(admin, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
    const tools = (await rpc(admin, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).data.result.tools;
    assert.ok(tools.length >= 12 && tools.every((t: any) => t.inputSchema.type === 'object'));
    assert.match((await tool(admin, 'whoami')).text, /mcp1/);
    const bad = await tool(admin, 'add_students', { rows: [{ name: 'A' }] });
    assert.equal(bad.isError, true);
    assert.match(bad.text, /invalid_rows/);
    const added = await tool(admin, 'add_students', { rows: [{ name: 'Asha Rao', externalId: 'M1', classes: ['7A'], guardians: [{ email: 'mom@mcp1.test', name: 'Mom' }] }] });
    assert.ok(!added.isError, added.text);
    await tool(admin, 'add_teachers', { rows: [{ name: 'Mr Rao', email: 'rao@mcp1.test', classes: ['7A'] }] });
    assert.match((await tool(admin, 'list_classes')).text, /rao@mcp1.test/);
    const csv = await tool(admin, 'import_csv', { kind: 'enrolments', csv: 'student_id,class\nM1,7B', dryRun: true });
    assert.match(csv.text, /dryRun/);
    assert.match((await tool(admin, 'find_api', { query: 'attendance' })).text, /\/classes\/\{id\}\/attendance/);
    const cls = JSON.parse((await tool(admin, 'call_api', { method: 'GET', path: '/api/v1/classes' })).text).classes;
    assert.equal(cls[0].name, '7A');
    assert.equal((await tool(admin, 'call_api', { method: 'GET', path: 'https://evil.example/x' })).isError, true);
    assert.equal((await tool(admin, 'call_api', { method: 'GET', path: '/api/v1/api-keys' })).isError, true, 'a key still cannot reach key management');
    const narrow = await key(o, ['people:read']);
    assert.ok(!(await tool(narrow, 'list_classes')).isError);
    const denied = await tool(narrow, 'add_classes', { rows: [{ name: 'Nope' }] });
    assert.equal(denied.isError, true); assert.match(denied.text, /people:write/);
    assert.equal((await tool(narrow, 'call_api', { method: 'GET', path: '/api/v1/classes' })).isError, true);
    assert.equal((await rpc(admin, { jsonrpc: '2.0', id: 3, method: 'nope' })).data.error.code, -32601);
  });

  it('offers resources and prompts, hides tools a key cannot use, hints which tools change data and makes call_api ask first', async () => {
    const o = await school('mcp2');
    const admin = await key(o, ['admin']), reader = await key(o, ['people:read', 'attendance:read']);
    await tool(admin, 'add_students', { rows: [{ name: 'Asha Rao', externalId: 'R1', classes: ['8A'], guardians: [{ email: 'mom@mcp2.test', name: 'Mom' }] }] });
    const init = (await rpc(reader, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })).data.result;
    assert.ok(init.capabilities.resources && init.capabilities.prompts && init.capabilities.tools);
    // a read-only key sees only read-only tools; an admin key sees them all
    const list = async (k: string) => (await rpc(k, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).data.result.tools as any[];
    const names = (await list(reader)).map((t) => t.name);
    assert.ok(names.includes('list_classes') && names.includes('attendance_summary') && names.includes('whoami'));
    assert.ok(!names.includes('add_students') && !names.includes('call_api') && !names.includes('add_student_sign_ins'));
    assert.ok((await list(reader)).every((t) => t.annotations.readOnlyHint === true), 'a read-only key is offered only read-only tools');
    const all = await list(admin), by = (n: string) => all.find((t) => t.name === n);
    assert.equal(by('list_classes').annotations.readOnlyHint, true);
    assert.equal(by('add_students').annotations.readOnlyHint, false); assert.equal(by('add_students').annotations.destructiveHint, false);
    assert.equal(by('call_api').annotations.destructiveHint, true);
    // resources
    const res = (await rpc(reader, { jsonrpc: '2.0', id: 3, method: 'resources/list' })).data.result.resources;
    assert.deepEqual(res.map((r: any) => r.uri).sort(), ['schoolkick://classes', 'schoolkick://school']);
    const school1 = JSON.parse((await rpc(admin, { jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'schoolkick://school' } })).data.result.contents[0].text);
    assert.equal(school1.school.name, 'mcp2'); assert.equal(school1.counts.classes, 1); assert.equal(school1.counts.students, 1);
    const cls = JSON.parse((await rpc(reader, { jsonrpc: '2.0', id: 5, method: 'resources/read', params: { uri: 'schoolkick://classes' } })).data.result.contents[0].text);
    assert.equal(cls.classes[0].name, '8A');
    assert.equal((await rpc(admin, { jsonrpc: '2.0', id: 6, method: 'resources/read', params: { uri: 'schoolkick://nope' } })).data.error.code, -32002);
    // prompts
    const prompts = (await rpc(admin, { jsonrpc: '2.0', id: 7, method: 'prompts/list' })).data.result.prompts;
    assert.deepEqual(prompts.map((p: any) => p.name), ['onboard_school_from_spreadsheet', 'weekly_attendance_digest']);
    const got = (await rpc(admin, { jsonrpc: '2.0', id: 8, method: 'prompts/get', params: { name: 'onboard_school_from_spreadsheet', arguments: { spreadsheet: 'name,class\nAsha,8A' } } })).data.result;
    assert.equal(got.messages[0].role, 'user'); assert.match(got.messages[0].content.text, /dryRun first/); assert.match(got.messages[0].content.text, /Asha,8A/);
    assert.equal((await rpc(admin, { jsonrpc: '2.0', id: 9, method: 'prompts/get', params: { name: 'nope' } })).data.error.code, -32602);
    // a change through call_api only runs after the person confirmed it
    const ask = await tool(admin, 'call_api', { method: 'POST', path: '/api/v1/classes', body: { name: 'Ask first' } });
    assert.equal(ask.isError, true); assert.match(ask.text, /confirm: true/);
    assert.ok(!JSON.parse((await tool(admin, 'call_api', { method: 'GET', path: '/api/v1/classes' })).text).classes.some((c: any) => c.name === 'Ask first'), 'nothing was created by the unconfirmed call');
    const done = await tool(admin, 'call_api', { method: 'POST', path: '/api/v1/classes', body: { name: 'Ask first' }, confirm: true });
    assert.ok(!done.isError, done.text);
  });
});

/** A small JSON Schema check (type, required, properties, items, oneOf, enum) so the OpenAPI document cannot drift from what the API really returns. */
function conforms(v: any, sc: any, at = '$'): string[] {
  if (!sc || Object.keys(sc).length === 0) return [];
  if (sc.oneOf) { const tries = sc.oneOf.map((o: any) => conforms(v, o, at)); return tries.some((t: string[]) => !t.length) ? [] : tries[0]; }
  const types = ([] as string[]).concat(sc.type ?? []);
  const actual = v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v;
  if (types.length && !types.includes(actual) && !(actual === 'integer' && types.includes('number'))) return [`${at}: expected ${types.join('|')}, got ${actual}`];
  if (sc.enum && !sc.enum.includes(v)) return [`${at}: ${JSON.stringify(v)} not in enum`];
  const out: string[] = [];
  if (actual === 'object') { for (const r of sc.required ?? []) if (!(r in v)) out.push(`${at}: missing ${r}`); for (const [k, sub] of Object.entries<any>(sc.properties ?? {})) if (k in v) out.push(...conforms(v[k], sub, `${at}.${k}`)); }
  if (actual === 'array') v.forEach((x: any, i: number) => out.push(...conforms(x, sc.items, `${at}[${i}]`)));
  return out;
}

describe('OpenAPI for the website API', () => {
  it('documents request and response schemas that match what the routes really send', async () => {
    const o = await school('pub9');
    await o.post(`${A}/users`, { email: 'teach@pub9.test', name: 'Tia', password: PW, roles: ['teacher'] });
    const w = await key(o, ['people:write', 'people:read', 'attendance:read', 'auth:login', 'sso:issue']);
    const doc = (await client(env.app).get(`${A}/openapi.json`)).data, op = (path: string, m: string) => doc.paths[`${A}${path}`][m];
    // every /public operation carries a key requirement and an error shape; the writes have request bodies
    for (const [path, ms] of Object.entries<any>(doc.paths)) if (path.startsWith(`${A}/public/`)) for (const [m, d] of Object.entries<any>(ms)) {
      assert.deepEqual(d.security, [{ bearerKey: [] }], `${m} ${path} asks for a key`);
      assert.ok(d.responses['401'] && d.responses['400'], `${m} ${path} documents errors`);
      if (m === 'post') assert.ok(d.requestBody, `${m} ${path} documents its body`);
      else assert.ok(Object.values<any>(d.responses).some((r) => r.content?.['application/json']?.schema), `${m} ${path} documents its reply`);
    }
    assert.ok(doc.paths['/mcp'].post.requestBody && doc.paths[`${A}/sso/consume`].post.requestBody);
    assert.ok(doc.components.schemas.Error && doc.components.securitySchemes.bearerKey);
    const reply = (path: string, m: string, status = '200') => op(path, m).responses[status].content['application/json'].schema;
    const check = (what: string, data: unknown, schema: unknown) => assert.deepEqual(conforms(data, schema), [], `${what} matches its schema`);
    const body = { rows: [{ name: 'Asha', externalId: 'Q1', classes: ['9A'], guardians: [{ email: 'q@pub9.test', name: 'Q' }] }] };
    check('request example', body, op('/public/learners', 'post').requestBody.content['application/json'].schema);
    check('GET key', (await call(w, 'GET', '/public/key')).data, reply('/public/key', 'get'));
    check('POST learners', (await call(w, 'POST', '/public/learners', body)).data, reply('/public/learners', 'post', '201'));
    check('dry run', (await call(w, 'POST', '/public/classes?dryRun=1', { name: 'Zed' })).data, reply('/public/classes', 'post', '201'));
    check('GET classes', (await call(w, 'GET', '/public/classes')).data, reply('/public/classes', 'get'));
    check('GET staff', (await call(w, 'GET', '/public/staff')).data, reply('/public/staff', 'get'));
    check('GET guardians', (await call(w, 'GET', '/public/guardians')).data, reply('/public/guardians', 'get'));
    check('GET attendance', (await call(w, 'GET', '/public/attendance')).data, reply('/public/attendance', 'get'));
    check('POST login', (await call(w, 'POST', '/public/auth/login', { email: 'teach@pub9.test', password: PW })).data, reply('/public/auth/login', 'post'));
    check('POST sso link', (await call(w, 'POST', '/public/sso/link', { email: 'teach@pub9.test' })).data, reply('/public/sso/link', 'post'));
    const bad = await call(w, 'POST', '/public/classes', { rows: [{ name: '' }] });
    check('error shape', bad.data, doc.components.schemas.Error);
  });
});

