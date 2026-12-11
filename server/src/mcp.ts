import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Kernel } from './kernel.ts';

/**
 * Model Context Protocol server (Streamable HTTP, JSON responses) at POST /mcp.
 * An AI agent signs in with an API key (Authorization: Bearer sk_...). Every tool is a call to the same REST API the website and app use,
 * made with that same key, so an agent can never do more than its key allows. A key with the `admin` scope can do everything an owner can.
 */
type Tool = { name: string; description: string; inputSchema: Record<string, unknown>; needs?: string; write?: boolean; run: (a: Record<string, any>) => { method: string; path: string; body?: unknown; text?: boolean } };
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (description: string) => ({ type: 'string', description });
const dry = (a: Record<string, any>) => (a.dryRun ? '?dryRun=1' : '');
const dryFlag = { dryRun: { type: 'boolean', description: 'Only check the rows and report problems; create nothing' } };
const KINDS = ['learners', 'guardians', 'classes', 'links', 'enrolments', 'staff', 'fees', 'learner_accounts'];

export const TOOLS: Tool[] = [
  { name: 'whoami', description: 'Which school this key belongs to and which scopes it has. Call this first.', inputSchema: obj({}), run: () => ({ method: 'GET', path: '/api/v1/public/key' }) },
  { name: 'list_classes', needs: 'people:read', description: 'Classes with student counts and teacher emails.', inputSchema: obj({}), run: () => ({ method: 'GET', path: '/api/v1/public/classes' }) },
  { name: 'list_students', needs: 'learners:read', description: 'Students (id, name, student ID).', inputSchema: obj({}), run: () => ({ method: 'GET', path: '/api/v1/public/learners' }) },
  { name: 'list_teachers_and_staff', needs: 'people:read', description: 'Teachers and other staff accounts.', inputSchema: obj({}), run: () => ({ method: 'GET', path: '/api/v1/public/staff' }) },
  { name: 'list_parents', needs: 'people:read', description: 'Parent accounts and the student IDs linked to each.', inputSchema: obj({}), run: () => ({ method: 'GET', path: '/api/v1/public/guardians' }) },
  { name: 'attendance_summary', needs: 'attendance:read', description: 'Attendance counts per class for one day (default today).', inputSchema: obj({ day: str('YYYY-MM-DD') }), run: (a) => ({ method: 'GET', path: `/api/v1/public/attendance${a.day ? `?day=${encodeURIComponent(a.day)}` : ''}` }) },
  { name: 'add_students', needs: 'people:write', write: true, description: 'Add one or more students. Each row: name, externalId (student ID), classes (list), guardians (list of {email, name}). Missing classes and parent accounts are created; nothing is created if any row is wrong.',
    inputSchema: obj({ rows: { type: 'array', maxItems: 500, items: obj({ name: str('Full name'), externalId: str('Student ID'), classes: { type: 'array', items: { type: 'string' } }, guardians: { type: 'array', items: obj({ email: str('Email'), name: str('Name') }, ['email']) } }, ['name']) }, ...dryFlag }, ['rows']),
    run: (a) => ({ method: 'POST', path: `/api/v1/public/learners${dry(a)}`, body: { rows: a.rows } }) },
  { name: 'add_parents', needs: 'people:write', write: true, description: 'Add parent accounts, optionally linked to students by student ID. Row: name, email, studentIds (list).',
    inputSchema: obj({ rows: { type: 'array', maxItems: 500, items: obj({ name: str('Full name'), email: str('Email'), studentIds: { type: 'array', items: { type: 'string' } } }, ['name', 'email']) }, ...dryFlag }, ['rows']),
    run: (a) => ({ method: 'POST', path: `/api/v1/public/guardians${dry(a)}`, body: { rows: a.rows } }) },
  { name: 'add_teachers', needs: 'admin', write: true, description: 'Add teacher (or registrar/finance) accounts and give teachers their classes. Needs an admin key. Row: name, email, role (teacher by default), classes (list).',
    inputSchema: obj({ rows: { type: 'array', maxItems: 500, items: obj({ name: str('Full name'), email: str('Email'), role: { type: 'string', enum: ['teacher', 'registrar', 'finance'] }, employeeNo: str('Employee number'), classes: { type: 'array', items: { type: 'string' } } }, ['name', 'email']) }, ...dryFlag }, ['rows']),
    run: (a) => ({ method: 'POST', path: `/api/v1/public/staff${dry(a)}`, body: { rows: a.rows } }) },
  { name: 'add_classes', needs: 'people:write', write: true, description: 'Create classes or sections. Row: name.', inputSchema: obj({ rows: { type: 'array', maxItems: 500, items: obj({ name: str('Class name') }, ['name']) }, ...dryFlag }, ['rows']), run: (a) => ({ method: 'POST', path: `/api/v1/public/classes${dry(a)}`, body: { rows: a.rows } }) },
  { name: 'link_parents_to_students', needs: 'people:write', write: true, description: 'Connect existing students to parents. Missing parent accounts are created. Row: studentId, guardianEmail, guardianName.',
    inputSchema: obj({ rows: { type: 'array', maxItems: 500, items: obj({ studentId: str('Student ID'), guardianEmail: str('Parent email'), guardianName: str('Parent name') }, ['studentId', 'guardianEmail']) }, ...dryFlag }, ['rows']),
    run: (a) => ({ method: 'POST', path: `/api/v1/public/links${dry(a)}`, body: { rows: a.rows } }) },
  { name: 'enrol_students_in_classes', needs: 'people:write', write: true, description: 'Put existing students into classes. Row: studentId, classes (list).',
    inputSchema: obj({ rows: { type: 'array', maxItems: 500, items: obj({ studentId: str('Student ID'), classes: { type: 'array', items: { type: 'string' } } }, ['studentId', 'classes']) }, ...dryFlag }, ['rows']),
    run: (a) => ({ method: 'POST', path: `/api/v1/public/enrolments${dry(a)}`, body: { rows: a.rows } }) },
  { name: 'add_student_sign_ins', needs: 'learner-accounts:write', write: true, description: 'Give existing students their own sign-in. Row: studentId, email, dateOfBirth (YYYY-MM-DD, optional). A student aged 13 or over gets it at once. A younger student, or one with no date of birth on record, is returned in `waiting`: a linked parent is asked to consent on their own screen, and you cannot skip that.',
    inputSchema: obj({ rows: { type: 'array', maxItems: 500, items: obj({ studentId: str('Student ID'), email: str('The student’s own email'), dateOfBirth: str('YYYY-MM-DD') }, ['studentId', 'email']) }, ...dryFlag }, ['rows']),
    run: (a) => ({ method: 'POST', path: `/api/v1/public/learner-accounts${dry(a)}`, body: { rows: a.rows } }) },
  { name: 'import_csv', needs: 'imports:write', write: true, description: 'Upload CSV text the way the Import centre does. Header rows: learners = name,external_id,class,guardian_name,guardian_email; guardians = name,email,student_id; staff = name,email,role,employee_no,designation,classes; classes = name; links = student_id,guardian_email,guardian_name; enrolments = student_id,class; fees = external_id,kind,description,amount_minor,due_date; learner_accounts = student_id,email,date_of_birth. Use ; between several classes or parents in one cell.',
    inputSchema: obj({ kind: { type: 'string', enum: KINDS }, csv: str('The whole CSV including the header row'), ...dryFlag }, ['kind', 'csv']),
    run: (a) => ({ method: 'POST', path: `/api/v1/public/imports?kind=${encodeURIComponent(a.kind)}${a.dryRun ? '&dryRun=1' : ''}`, body: a.csv, text: true }) },
  { name: 'sign_in_link', needs: 'sso:issue', write: true, description: 'Make a one-time link (5 minutes) that signs a teacher, parent or learner into the app. Optional next path such as /fees.', inputSchema: obj({ email: str('Account email'), next: str('Page to open, for example /fees') }, ['email']), run: (a) => ({ method: 'POST', path: '/api/v1/public/sso/link', body: { email: a.email, next: a.next } }) },
  { name: 'find_api', description: 'Search the full REST API (every screen of the app has an endpoint) by keyword, for example "fees", "attendance", "exam". Returns method, path, who may call it and a summary. Use this before call_api.', inputSchema: obj({ query: str('Keyword'), limit: { type: 'number' } }),
    run: () => ({ method: 'GET', path: '/api/v1/openapi.json' }) },
  { name: 'call_api', needs: 'admin', write: true, description: 'Call any signed-in REST endpoint as the school owner (needs an admin key). method is GET, POST or PUT; path starts with /api/v1/. Use find_api to discover endpoints. Changes are recorded in the audit log under the key.',
    inputSchema: obj({ method: { type: 'string', enum: ['GET', 'POST', 'PUT'] }, path: str('For example /api/v1/classes or /api/v1/fees/invoices?status=overdue'), body: { type: 'object', description: 'JSON body for POST and PUT' }, confirm: { type: 'boolean', description: 'Required for POST and PUT. Set it to true only after the person has agreed to this exact change' } }, ['method', 'path']),
    run: (a) => { if (!/^\/api\/v1\/[\w\-./?=&%:,]*$/.test(a.path ?? '') || /\.\./.test(a.path)) throw new Error('path must start with /api/v1/'); return { method: String(a.method).toUpperCase(), path: a.path, body: a.body }; } },
];

/** Read-only context an assistant can pull in without a tool call. */
const RESOURCES = [
  { uri: 'schoolkick://school', name: 'School summary', description: 'The school this key belongs to, its scopes, and how many classes, students, teachers and parents it has.', mimeType: 'application/json' },
  { uri: 'schoolkick://classes', name: 'Classes', description: 'Every class with its student count and teacher emails.', mimeType: 'application/json' },
];
type Prompt = { name: string; description: string; arguments: { name: string; description: string; required?: boolean }[]; text: (a: Record<string, string>) => string };
const PROMPTS: Prompt[] = [
  { name: 'onboard_school_from_spreadsheet', description: 'Set up classes, teachers, students and parents from a spreadsheet the person gives you, checking everything before creating it.',
    arguments: [{ name: 'spreadsheet', description: 'The spreadsheet pasted as CSV or described in words. Leave empty to ask for it.' }],
    text: (a) => `Help me set up my school in SchoolKick from my spreadsheet.\n\n1. Call whoami and read the schoolkick://school resource so you know what already exists.\n2. ${a.spreadsheet ? `Use this data:\n${a.spreadsheet}` : 'Ask me to paste the spreadsheet (as CSV) with its column names.'}\n3. Map its columns to SchoolKick's: classes (name), teachers (name, email, classes), students (name, studentId, class, parent name and email).\n4. Run import_csv or the add_* tools with dryRun first and show me every problem in plain words. Fix the file with me; do not guess missing emails or student IDs.\n5. Only when the dry run is clean and I say yes, run it for real, then summarise what was created and which parents still need an invitation.\nNever create sign-ins for students under 13 yourself: add_student_sign_ins lists them as waiting and a parent consents on their own screen.` },
  { name: 'weekly_attendance_digest', description: 'Write a short attendance digest for the week: who is absent most, which classes are low, and what to follow up.',
    arguments: [{ name: 'week_start', description: 'Monday of the week, YYYY-MM-DD. Leave empty for this week.' }],
    text: (a) => `Write an attendance digest for the week${a.week_start ? ` starting ${a.week_start}` : ' so far'}.\n\n1. Call list_classes, then attendance_summary for each school day of the week (use the day argument).\n2. For each class give present, absent and late counts and the attendance rate; name any class under 90%.\n3. If the key allows call_api, use find_api for "absent" to look for repeat absentees, and list the students absent three or more days.\n4. Finish with three follow-ups for the office, in plain words. Do not message parents or change anything.` },
];

const MAX_TEXT = 60_000;
export function mcpModule(k: Kernel) {
  const rpc = (id: unknown, result: unknown) => ({ jsonrpc: '2.0', id, result });
  const fail = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
  const keyOf = (c: Context) => /^Bearer (sk_[A-Za-z0-9_-]{20,})$/.exec(c.req.header('authorization') ?? '')?.[1];

  /** What the caller's key may do, or null when it cannot be read (then nothing is hidden and the API refuses what the key cannot do). */
  async function scopesOf(c: Context): Promise<string[] | null> {
    const host = c.req.header('host') ?? 'localhost';
    const res = await k.app.request(`http://${host}/api/v1/public/key`, { headers: { authorization: `Bearer ${keyOf(c)}`, host, 'x-forwarded-for': c.req.header('x-forwarded-for') ?? '' } });
    return res.ok ? ((await res.json()) as { scopes: string[] }).scopes : null;
  }
  async function readResource(c: Context, uri: string) {
    const host = c.req.header('host') ?? 'localhost', get = async (path: string) => { const r = await k.app.request(`http://${host}${path}`, { headers: { authorization: `Bearer ${keyOf(c)}`, host, 'x-forwarded-for': c.req.header('x-forwarded-for') ?? '' } }); return r.ok ? await r.json() : { error: `HTTP ${r.status}: this key may not read that` }; };
    let data: unknown;
    if (uri === 'schoolkick://school') {
      const [key, classes, staff, parents, students] = await Promise.all([get('/api/v1/public/key'), get('/api/v1/public/classes'), get('/api/v1/public/staff'), get('/api/v1/public/guardians'), get('/api/v1/public/learners')]) as any[];
      data = { ...key, counts: { classes: classes.classes?.length ?? null, staff: staff.staff?.length ?? null, parents: parents.guardians?.length ?? null, students: students.learners?.length ?? null } };
    } else if (uri === 'schoolkick://classes') data = await get('/api/v1/public/classes');
    else throw Object.assign(new Error(`Unknown resource ${uri}`), { rpc: -32002 });
    return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 1) }] };
  }

  async function callTool(c: Context, name: string, args: Record<string, any>) {
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) return { isError: true, content: [{ type: 'text', text: `Unknown tool ${name}` }] };
    const text = (s: string, isError = false) => ({ isError, content: [{ type: 'text', text: s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}\n… (cut at ${MAX_TEXT} characters; ask for less, or add filters)` : s }] });
    let spec: ReturnType<Tool['run']>;
    try { spec = tool.run(args ?? {}); } catch (e: any) { return text(String(e.message ?? e), true); }
    // call_api can change anything an owner can. The first call only describes what it would do; it runs once the person has said yes and confirm is true.
    if (name === 'call_api' && spec.method !== 'GET' && args.confirm !== true)
      return text(`Not run yet. This would ${spec.method} ${spec.path}${spec.body ? ` with ${JSON.stringify(spec.body).slice(0, 400)}` : ''}. Tell the person what it will change and ask them to confirm. If they agree, call call_api again with the same arguments and confirm: true.`, true);
    const headers: Record<string, string> = { authorization: `Bearer ${keyOf(c)}`, host: c.req.header('host') ?? 'localhost', 'x-forwarded-for': c.req.header('x-forwarded-for') ?? '', 'x-forwarded-proto': c.req.header('x-forwarded-proto') ?? '' };
    let body: string | undefined;
    if (spec.body !== undefined && spec.method !== 'GET') { body = spec.text ? String(spec.body) : JSON.stringify(spec.body); headers['content-type'] = spec.text ? 'text/csv' : 'application/json'; }
    const res = await k.app.request(`http://${headers.host}${spec.path}`, { method: spec.method, headers, body });
    const raw = await res.text();
    if (name === 'find_api' && res.ok) {
      const doc = JSON.parse(raw), q = String(args.query ?? '').toLowerCase().split(/\s+/).filter(Boolean), out: unknown[] = [];
      for (const [path, ms] of Object.entries<any>(doc.paths)) for (const [m, d] of Object.entries<any>(ms)) {
        const hay = `${m} ${path} ${d.summary}`.toLowerCase();
        if (q.every((w) => hay.includes(w))) out.push({ method: m.toUpperCase(), path, who: d['x-roles'], summary: d.summary });
      }
      return text(JSON.stringify({ matches: out.length, endpoints: out.slice(0, Math.min(Number(args.limit) || 25, 100)) }, null, 1));
    }
    let pretty = raw; try { pretty = JSON.stringify(JSON.parse(raw), null, 1); } catch { /* not JSON */ }
    return text(res.ok ? pretty : `HTTP ${res.status}: ${pretty}`, !res.ok);
  }

  async function handle(c: Context, m: any): Promise<unknown | null> {
    if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return fail(m?.id ?? null, -32600, 'Invalid request');
    if (m.id === undefined) return null;                                  // a notification: no reply
    switch (m.method) {
      case 'initialize': return rpc(m.id, { protocolVersion: ['2025-06-18', '2025-03-26', '2024-11-05'].includes(m.params?.protocolVersion) ? m.params.protocolVersion : '2025-06-18', capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: false }, prompts: { listChanged: false } },
        serverInfo: { name: 'schoolkick', version: '0.5.0' }, instructions: 'You manage a school in SchoolKick. Start with whoami. Prefer the add_* and import_csv tools for people, always try dryRun first for large changes, and use find_api then call_api for everything else.' });
      case 'ping': return rpc(m.id, {});
      case 'tools/list': {
        // A key only sees the tools it can use (admin sees all). The server still checks every call, so hiding is a convenience, not the guard.
        const scopes = await scopesOf(c), can = (t: Tool) => !scopes || !t.needs || scopes.includes('admin') || scopes.includes(t.needs);
        return rpc(m.id, { tools: TOOLS.filter(can).map(({ name, description, inputSchema, write }) => ({ name, description, inputSchema,
          // Clients use these hints to ask the person before running something that changes data.
          annotations: { readOnlyHint: !write, destructiveHint: name === 'call_api', idempotentHint: !write, openWorldHint: false } })) });
      }
      case 'resources/list': return rpc(m.id, { resources: RESOURCES.map(({ uri, name, description, mimeType }) => ({ uri, name, description, mimeType })) });
      case 'resources/read': return rpc(m.id, await readResource(c, String(m.params?.uri ?? '')));
      case 'prompts/list': return rpc(m.id, { prompts: PROMPTS.map(({ name, description, arguments: args }) => ({ name, description, arguments: args })) });
      case 'prompts/get': {
        const pr = PROMPTS.find((x) => x.name === m.params?.name);
        return pr ? rpc(m.id, { description: pr.description, messages: [{ role: 'user', content: { type: 'text', text: pr.text(m.params?.arguments ?? {}) } }] }) : fail(m.id, -32602, `Unknown prompt ${m.params?.name}`);
      }
      case 'tools/call': return rpc(m.id, await callTool(c, String(m.params?.name ?? ''), m.params?.arguments ?? {}));
      default: return fail(m.id, -32601, `Method not found: ${m.method}`);
    }
  }

  k.app.use('/mcp', bodyLimit({ maxSize: 2 * 1024 * 1024, onError: (c) => c.json(fail(null, -32000, 'Body too large'), 413) }));
  k.app.post('/mcp', async (c) => {
    if (!keyOf(c)) return c.json({ error: { code: 'unauthenticated', message: 'Send your key as: Authorization: Bearer sk_…' } }, 401, { 'WWW-Authenticate': 'Bearer realm="schoolkick"' });
    const body = await c.req.json().catch(() => null);
    if (body === null) return c.json(fail(null, -32700, 'Parse error'), 400);
    if (Array.isArray(body)) { const out = (await Promise.all(body.map((m) => handle(c, m)))).filter((r) => r !== null); return out.length ? c.json(out) : c.body(null, 202); }
    let r: unknown;
    try { r = await handle(c, body); } catch (e: any) { return c.json(fail((body as any)?.id ?? null, e.rpc ?? -32603, String(e.message ?? e))); }
    return r === null ? c.body(null, 202) : c.json(r);
  });
  k.app.get('/mcp', (c) => c.json({ error: { code: 'method_not_allowed', message: 'This MCP server answers POST requests with JSON (no event stream).' } }, 405, { Allow: 'POST' }));
}
