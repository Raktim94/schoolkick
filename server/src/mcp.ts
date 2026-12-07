import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Kernel } from './kernel.ts';

/**
 * Model Context Protocol server (Streamable HTTP, JSON responses) at POST /mcp.
 * An AI agent signs in with an API key (Authorization: Bearer sk_...). Every tool is a call to the same REST API the website and app use,
 * made with that same key, so an agent can never do more than its key allows. A key with the `admin` scope can do everything an owner can.
 */
type Tool = { name: string; description: string; inputSchema: Record<string, unknown>; run: (a: Record<string, any>) => { method: string; path: string; body?: unknown; text?: boolean } };
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (description: string) => ({ type: 'string', description });
const dry = (a: Record<string, any>) => (a.dryRun ? '?dryRun=1' : '');
const dryFlag = { dryRun: { type: 'boolean', description: 'Only check the rows and report problems; create nothing' } };
const KINDS = ['learners', 'guardians', 'classes', 'links', 'enrolments', 'staff', 'fees'];

export const TOOLS: Tool[] = [
  { name: 'whoami', description: 'Which school this key belongs to and which scopes it has. Call this first.', inputSchema: obj({}), run: () => ({ method: 'GET', path: '/api/v1/public/key' }) },
  { name: 'list_classes', description: 'Classes with student counts and teacher emails.', inputSchema: obj({}), run: () => ({ method: 'GET', path: '/api/v1/public/classes' }) },
  { name: 'list_students', description: 'Students (id, name, student ID).', inputSchema: obj({}), run: () => ({ method: 'GET', path: '/api/v1/public/learners' }) },
  { name: 'list_teachers_and_staff', description: 'Teachers and other staff accounts.', inputSchema: obj({}), run: () => ({ method: 'GET', path: '/api/v1/public/staff' }) },
  { name: 'list_parents', description: 'Parent accounts and the student IDs linked to each.', inputSchema: obj({}), run: () => ({ method: 'GET', path: '/api/v1/public/guardians' }) },
  { name: 'attendance_summary', description: 'Attendance counts per class for one day (default today).', inputSchema: obj({ day: str('YYYY-MM-DD') }), run: (a) => ({ method: 'GET', path: `/api/v1/public/attendance${a.day ? `?day=${encodeURIComponent(a.day)}` : ''}` }) },
  { name: 'add_students', description: 'Add one or more students. Each row: name, externalId (student ID), classes (list), guardians (list of {email, name}). Missing classes and parent accounts are created; nothing is created if any row is wrong.',
    inputSchema: obj({ rows: { type: 'array', maxItems: 500, items: obj({ name: str('Full name'), externalId: str('Student ID'), classes: { type: 'array', items: { type: 'string' } }, guardians: { type: 'array', items: obj({ email: str('Email'), name: str('Name') }, ['email']) } }, ['name']) }, ...dryFlag }, ['rows']),
    run: (a) => ({ method: 'POST', path: `/api/v1/public/learners${dry(a)}`, body: { rows: a.rows } }) },
  { name: 'add_parents', description: 'Add parent accounts, optionally linked to students by student ID. Row: name, email, studentIds (list).',
    inputSchema: obj({ rows: { type: 'array', maxItems: 500, items: obj({ name: str('Full name'), email: str('Email'), studentIds: { type: 'array', items: { type: 'string' } } }, ['name', 'email']) }, ...dryFlag }, ['rows']),
    run: (a) => ({ method: 'POST', path: `/api/v1/public/guardians${dry(a)}`, body: { rows: a.rows } }) },
  { name: 'add_teachers', description: 'Add teacher (or registrar/finance) accounts and give teachers their classes. Needs an admin key. Row: name, email, role (teacher by default), classes (list).',
    inputSchema: obj({ rows: { type: 'array', maxItems: 500, items: obj({ name: str('Full name'), email: str('Email'), role: { type: 'string', enum: ['teacher', 'registrar', 'finance'] }, employeeNo: str('Employee number'), classes: { type: 'array', items: { type: 'string' } } }, ['name', 'email']) }, ...dryFlag }, ['rows']),
    run: (a) => ({ method: 'POST', path: `/api/v1/public/staff${dry(a)}`, body: { rows: a.rows } }) },
  { name: 'add_classes', description: 'Create classes or sections. Row: name.', inputSchema: obj({ rows: { type: 'array', maxItems: 500, items: obj({ name: str('Class name') }, ['name']) }, ...dryFlag }, ['rows']), run: (a) => ({ method: 'POST', path: `/api/v1/public/classes${dry(a)}`, body: { rows: a.rows } }) },
  { name: 'link_parents_to_students', description: 'Connect existing students to parents. Missing parent accounts are created. Row: studentId, guardianEmail, guardianName.',
    inputSchema: obj({ rows: { type: 'array', maxItems: 500, items: obj({ studentId: str('Student ID'), guardianEmail: str('Parent email'), guardianName: str('Parent name') }, ['studentId', 'guardianEmail']) }, ...dryFlag }, ['rows']),
    run: (a) => ({ method: 'POST', path: `/api/v1/public/links${dry(a)}`, body: { rows: a.rows } }) },
  { name: 'enrol_students_in_classes', description: 'Put existing students into classes. Row: studentId, classes (list).',
    inputSchema: obj({ rows: { type: 'array', maxItems: 500, items: obj({ studentId: str('Student ID'), classes: { type: 'array', items: { type: 'string' } } }, ['studentId', 'classes']) }, ...dryFlag }, ['rows']),
    run: (a) => ({ method: 'POST', path: `/api/v1/public/enrolments${dry(a)}`, body: { rows: a.rows } }) },
  { name: 'import_csv', description: 'Upload CSV text the way the Import centre does. Header rows: learners = name,external_id,class,guardian_name,guardian_email; guardians = name,email,student_id; staff = name,email,role,employee_no,designation,classes; classes = name; links = student_id,guardian_email,guardian_name; enrolments = student_id,class; fees = external_id,kind,description,amount_minor,due_date. Use ; between several classes or parents in one cell.',
    inputSchema: obj({ kind: { type: 'string', enum: KINDS }, csv: str('The whole CSV including the header row'), ...dryFlag }, ['kind', 'csv']),
    run: (a) => ({ method: 'POST', path: `/api/v1/public/imports?kind=${encodeURIComponent(a.kind)}${a.dryRun ? '&dryRun=1' : ''}`, body: a.csv, text: true }) },
  { name: 'sign_in_link', description: 'Make a one-time link (5 minutes) that signs a teacher, parent or learner into the app. Optional next path such as /fees.', inputSchema: obj({ email: str('Account email'), next: str('Page to open, for example /fees') }, ['email']), run: (a) => ({ method: 'POST', path: '/api/v1/public/sso/link', body: { email: a.email, next: a.next } }) },
  { name: 'find_api', description: 'Search the full REST API (every screen of the app has an endpoint) by keyword, for example "fees", "attendance", "exam". Returns method, path, who may call it and a summary. Use this before call_api.', inputSchema: obj({ query: str('Keyword'), limit: { type: 'number' } }),
    run: () => ({ method: 'GET', path: '/api/v1/openapi.json' }) },
  { name: 'call_api', description: 'Call any signed-in REST endpoint as the school owner (needs an admin key). method is GET, POST or PUT; path starts with /api/v1/. Use find_api to discover endpoints. Changes are recorded in the audit log under the key.',
    inputSchema: obj({ method: { type: 'string', enum: ['GET', 'POST', 'PUT'] }, path: str('For example /api/v1/classes or /api/v1/fees/invoices?status=overdue'), body: { type: 'object', description: 'JSON body for POST and PUT' } }, ['method', 'path']),
    run: (a) => { if (!/^\/api\/v1\/[\w\-./?=&%:,]*$/.test(a.path ?? '') || /\.\./.test(a.path)) throw new Error('path must start with /api/v1/'); return { method: String(a.method).toUpperCase(), path: a.path, body: a.body }; } },
];

const MAX_TEXT = 60_000;
export function mcpModule(k: Kernel) {
  const rpc = (id: unknown, result: unknown) => ({ jsonrpc: '2.0', id, result });
  const fail = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
  const keyOf = (c: Context) => /^Bearer (sk_[A-Za-z0-9_-]{20,})$/.exec(c.req.header('authorization') ?? '')?.[1];

  async function callTool(c: Context, name: string, args: Record<string, any>) {
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) return { isError: true, content: [{ type: 'text', text: `Unknown tool ${name}` }] };
    const text = (s: string, isError = false) => ({ isError, content: [{ type: 'text', text: s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}\n… (cut at ${MAX_TEXT} characters; ask for less, or add filters)` : s }] });
    let spec: ReturnType<Tool['run']>;
    try { spec = tool.run(args ?? {}); } catch (e: any) { return text(String(e.message ?? e), true); }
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
      case 'initialize': return rpc(m.id, { protocolVersion: ['2025-06-18', '2025-03-26', '2024-11-05'].includes(m.params?.protocolVersion) ? m.params.protocolVersion : '2025-06-18', capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'schoolkick', version: '0.3.0' }, instructions: 'You manage a school in SchoolKick. Start with whoami. Prefer the add_* and import_csv tools for people, always try dryRun first for large changes, and use find_api then call_api for everything else.' });
      case 'ping': return rpc(m.id, {});
      case 'tools/list': return rpc(m.id, { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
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
    const r = await handle(c, body);
    return r === null ? c.body(null, 202) : c.json(r);
  });
  k.app.get('/mcp', (c) => c.json({ error: { code: 'method_not_allowed', message: 'This MCP server answers POST requests with JSON (no event stream).' } }, 405, { Allow: 'POST' }));
}
