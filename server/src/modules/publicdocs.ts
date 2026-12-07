import type { Kernel } from '../kernel.ts';
import { SCOPES } from './integrations.ts';

/** OpenAPI request and response schemas for the website API (/public/*, the one-time sign-in link and /mcp). Kept apart from the handlers so they read as documentation. */
const S = { type: 'string' }, B = { type: 'boolean' }, I = { type: 'integer' };
const obj = (properties: Record<string, unknown>, required: string[] = [], extra: Record<string, unknown> = {}) => ({ type: 'object', properties, ...(required.length ? { required } : {}), ...extra });
const arr = (items: unknown, extra: Record<string, unknown> = {}) => ({ type: 'array', items, ...extra });
const strs = arr(S);
const rows = (item: object, what: string) => ({ description: `${what} Send one object, or {"rows": [...]} with up to 500. Everything is checked first: if any row is wrong nothing is created.`, oneOf: [item, obj({ rows: arr(item, { minItems: 1, maxItems: 500 }) }, ['rows'])] });
const user = obj({ id: S, name: S, email: S, roles: strs }, ['id', 'name', 'email', 'roles']);
const issue = obj({ row: I, field: S, message: S }, ['row', 'field', 'message']);
const summary = obj({ newClasses: I, newGuardians: I, links: I, enrolments: I, newLearnerAccounts: I, consentRequests: I });
const waitingRows = arr(obj({ row: I, studentId: S, email: S, reason: S }), { description: 'Rows that did not create a sign-in because a parent must consent first. The parent is asked on their own screen' });
const bulkResult = obj({ rows: { ...I, description: 'Rows received' }, created: { ...I, description: 'Records created' }, newAccounts: { type: 'array', description: 'Sign-in accounts that were created (people choose their own password later)', items: obj({ id: S, email: S, name: S }) }, summary, waiting: waitingRows, batchId: { ...S, description: 'Use in the app Import centre to undo this batch while nothing refers to it' }, dryRun: { ...B, description: 'Present and true when ?dryRun=1 was used; nothing was created' } }, ['rows']);
const dryRun = { description: 'Only check the rows and report problems; create nothing', schema: { type: 'string', enum: ['1'] } };
const link = obj({ ok: B, user, appUrl: { type: ['string', 'null'], description: 'Send the visitor here. It opens a page with a Continue button; pressing it signs them in once' }, expiresInSeconds: { type: ['integer', 'null'] } }, ['ok', 'user', 'appUrl']);
const next = { type: 'string', description: 'App page to open after sign-in, for example /fees. Must start with a single /' };
const written = (schema: object) => ({ request: { schema }, response: { status: '201', schema: bulkResult, description: 'Created, or checked when ?dryRun=1' }, query: { dryRun } });

export function describePublicApi(k: Kernel) {
  const d = k.describe;
  d('get', '/public/key', { response: { schema: obj({ school: obj({ name: S, timezone: S, currency: S }), scopes: arr({ type: 'string', enum: [...SCOPES] }) }, ['school', 'scopes']) } });
  d('get', '/public/classes', { response: { schema: obj({ classes: arr(obj({ id: S, name: S, learners: I, teachers: { ...strs, description: 'Teacher emails' } })) }) } });
  d('get', '/public/staff', { response: { schema: obj({ staff: arr(obj({ id: S, name: S, email: S, roles: strs, active: B })) }) } });
  d('get', '/public/guardians', { response: { schema: obj({ guardians: arr(obj({ id: S, name: S, email: S, active: B, studentIds: strs })) }) } });
  d('get', '/public/attendance', { query: { day: { description: 'YYYY-MM-DD in the school’s time zone; defaults to today' } },
    response: { schema: obj({ classes: arr(obj({ id: S, name: S, day: S, expected: I, present: I, absent: I, late: I, excused: I })) }) } });
  d('get', '/public/learners', { response: { schema: obj({ learners: arr(obj({ id: S, name: S, externalId: { type: ['string', 'null'] } })) }) } });
  d('get', '/public/admissions', { response: { schema: obj({ states: arr(obj({ state: S, n: I })) }) } });
  d('get', '/public/invoices/:number', { response: { schema: obj({ invoice: obj({ number: S, currency: S, amountMinor: { type: 'number' }, dueDate: S, paidMinor: { type: 'number' } }, ['number']) }) } });
  d('post', '/public/enquiries', { request: { schema: obj({ name: S, email: S, phone: { ...S, description: 'Give an email or a phone number' }, learnerName: S, interest: S, message: S }, ['name']) }, response: { status: '201', schema: obj({ id: S }, ['id']) } });
  d('post', '/public/learners', written(rows(obj({ name: S, externalId: { ...S, description: 'Your student ID' }, classes: { ...strs, description: 'Class names; missing ones are created' }, class: S, guardians: arr(obj({ email: S, name: S }, ['email'])) }, ['name']), 'Students.')));
  d('post', '/public/guardians', written(rows(obj({ name: S, email: S, studentIds: { ...strs, description: 'Student IDs to link to' } }, ['name', 'email']), 'Parent accounts.')));
  d('post', '/public/classes', written(rows(obj({ name: S }, ['name']), 'Classes.')));
  d('post', '/public/links', written(rows(obj({ studentId: S, guardianEmail: S, guardianName: S }, ['studentId', 'guardianEmail']), 'Student to parent links.')));
  d('post', '/public/enrolments', written(rows(obj({ studentId: S, classes: strs }, ['studentId', 'classes']), 'Put existing students into classes.')));
  d('post', '/public/learner-accounts', written(rows(obj({ studentId: S, email: { ...S, description: 'The student’s own sign-in address' }, dateOfBirth: { ...S, description: 'YYYY-MM-DD. Used only when the student record has none; it never overrides a recorded date' } }, ['studentId', 'email']), 'Student sign-ins. Needs learner-accounts:write.')));
  d('post', '/public/staff', { ...written(rows(obj({ name: S, email: S, role: { type: 'string', enum: ['teacher', 'registrar', 'finance'], default: 'teacher' }, employeeNo: S, designation: S, classes: strs }, ['name', 'email']), 'Teachers and other staff. Needs the admin scope.')) });
  d('post', '/public/imports', { request: { contentType: 'text/csv', schema: { type: 'string', description: 'The whole CSV including its header row' } }, response: { status: '201', schema: bulkResult }, query: { kind: { description: 'What the file holds', schema: { type: 'string', enum: ['learners', 'guardians', 'classes', 'links', 'enrolments', 'staff', 'fees', 'learner_accounts'] } }, dryRun } });
  d('post', '/public/auth/login', { request: { schema: obj({ email: S, password: S, code: { ...S, description: '6-digit two-step code, when the person uses one (the first reply is 401 mfa_required)' }, next, link: { ...B, description: 'Send false to only check the password and get no link' } }, ['email', 'password']) }, response: { schema: link } });
  d('post', '/public/sso/link', { request: { schema: obj({ email: S, next }, ['email']) }, response: { schema: obj({ user, appUrl: S, expiresInSeconds: I }, ['user', 'appUrl']) } });
  d('get', '/sso/consume', { auth: 'none', query: { token: { description: 'From the appUrl a /public route returned' }, next }, response: { contentType: 'text/html', schema: { type: 'string' }, description: 'A page with a Continue button. The link is not used up by this request, so mail scanners and previews do no harm' } });
  d('post', '/sso/consume', { auth: 'none', request: { contentType: 'application/x-www-form-urlencoded', schema: obj({ token: S, next }, ['token']) }, response: { status: '303', description: 'Signed in: redirects into the app with the session cookie set. A used or expired link redirects to /app/?sso=expired' } });

  k.document('/mcp', 'post', {
    summary: 'Model Context Protocol server (Streamable HTTP, JSON replies) for AI assistants. Needs a key; the key decides what the tools may do',
    security: [{ bearerKey: [] }], 'x-roles': 'API key',
    requestBody: { required: true, content: { 'application/json': { schema: obj({ jsonrpc: { const: '2.0' }, id: { type: ['string', 'integer'] }, method: { type: 'string', enum: ['initialize', 'ping', 'tools/list', 'tools/call'] }, params: { type: 'object' } }, ['jsonrpc', 'method']) } } },
    responses: { '200': { description: 'A JSON-RPC 2.0 reply', content: { 'application/json': { schema: obj({ jsonrpc: { const: '2.0' }, id: {}, result: { type: 'object' }, error: obj({ code: I, message: S }) }) } } }, '202': { description: 'A notification: no reply' }, '401': { description: 'No or invalid key' } },
  });
}
