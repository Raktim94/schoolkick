import { Hono } from 'hono';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie } from 'hono/cookie';
import { randomUUID } from 'node:crypto';
import { limiter, principalFor, principalForKey } from './auth.ts';
import type { Principal, Role } from './auth.ts';
import { scoped } from './db.ts';
import type { Db, Tx } from './db.ts';

export class ApiError extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503;
  code: string;
  extra?: object;
  constructor(status: ApiError['status'], code: string, message: string, extra?: object) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const SESSION_COOKIE = 'schoolkick_session';
type Rec = Record<string, unknown>;
export type PublicCtx = { c: Context; db: Db; ip: string; body: () => Promise<Rec> };
/** Context for signed-in routes. It deliberately has no `db`: handlers get only the tenant-scoped transaction `q`, so row-level security always applies. */
export type Ctx = Omit<PublicCtx, 'db'> & {
  p: Principal;
  /** Transaction pinned to the caller's tenant (row-level security applies). */
  q: Tx;
  staff: boolean;
  param: (n: string) => string;
  qs: (n: string) => string | undefined;
  audit: (action: string, entity?: string, id?: string, meta?: object) => Promise<unknown>;
  /** Run something after this request's transaction has committed (for example sending email about rows it created). Failures are logged, never raised. */
  after: (fn: () => Promise<unknown>) => void;
};
type Out = Response | object | void;

/** 404 unless this school has that record, so an id from elsewhere never reads as an empty list. The table name is fixed by the type, never taken from a request. */
export async function mustExist(x: Ctx, table: 'exams' | 'learners' | 'users' | 'drives' | 'payroll_runs' | 'api_keys' | 'classes', id: string, what: string) {
  if (!(await x.q.query(`select 1 from ${table} where id::text = $1 and tenant_id = $2`, [id, x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', `${what} not found`);
}
export type RouteMeta = { method: string; path: string; summary: string; access: 'public' | Role[] };

/**
 * Route registry with default-deny: a route is either declared `public` on purpose, or names the roles
 * allowed (empty list = any signed-in user). Authentication, role check, tenant scoping and audit
 * plumbing are done here once, so handlers cannot forget them. The OpenAPI document comes from the same list.
 */
export function createKernel(db: Db, opts: { log?: boolean; hstsMaxAge?: number; trustProxy?: boolean; requireStaffMfa?: boolean } = {}) {
  const app = new Hono();
  const routes: RouteMeta[] = [];
  // Client address for rate limits and the session list. Behind a reverse proxy (the default) the first X-Forwarded-For entry is used;
  // with TRUST_PROXY=0 (direct exposure) that header is ignored, because any client could forge it to dodge limits.
  const trust = opts.trustProxy !== false;
  const keyLimit = limiter(db, 'key', 600, 60_000);
  const ip = (c: Context) => (trust ? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() : undefined)
    ?? (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress ?? 'local';
  const body = (c: Context) => async (): Promise<Rec> => {
    const b = await c.req.json().catch(() => null);
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new ApiError(400, 'invalid_request', 'JSON object body required');
    return b as Rec;
  };
  const reply = (c: Context, out: Out) => (out instanceof Response ? out : c.json(out ?? { ok: true }));

  app.use('*', async (c, next) => {
    const rid = randomUUID().slice(0, 8), t0 = performance.now();
    c.header('X-Request-Id', rid);
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    // Opt-in HSTS (HSTS_MAX_AGE seconds). Host-only: never includeSubDomains/preload, because this app may share a parent domain with other sites.
    // Sent only on requests that arrived over HTTPS (directly or via a proxy), so plain-HTTP LAN installs are unaffected.
    if (opts.hstsMaxAge && opts.hstsMaxAge > 0 && (c.req.header('x-forwarded-proto')?.split(',')[0].trim() === 'https' || new URL(c.req.url).protocol === 'https:')) c.header('Strict-Transport-Security', `max-age=${Math.floor(opts.hstsMaxAge)}`);
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    // style-src allows one hashed stylesheet: React Aria injects a single `touch-action` rule at runtime. If a React Aria upgrade changes
    // that rule the browser reports the new hash in a CSP console error (the browser e2e fails on console errors); update the hash then.
    // The signed-in app (/app) and the API keep the strict policy: no inline script at all. The public marketing pages are a static
    // Next.js export whose bootstrap data is inlined in <script> tags that cannot carry per-request nonces; under the strict policy the browser
    // blocks them, the pages never hydrate and every client-side control (Copy buttons, tabs, menu) is dead. They get `script-src 'unsafe-inline'`.
    const strictPath = /^\/(app|api)(\/|$)/.test(c.req.path);
    c.header('Content-Security-Policy', `default-src 'self'; ${strictPath ? '' : "script-src 'self' 'unsafe-inline'; style-src-attr 'unsafe-inline'; "}style-src 'self' 'sha256-38RhXrc7EdReTKsOm23ZPOCUgniTUUcjky8QOOrQx6o='; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`);
    if (/^\/(app|api)(\/|$)/.test(c.req.path)) c.header('X-Robots-Tag', 'noindex, nofollow'); // keep the product out of search; robots.txt must NOT block it or crawlers never see this
    if (c.req.path.startsWith('/api/')) c.header('Cache-Control', 'no-store');
    if (opts.log) console.log(JSON.stringify({ level: 'info', rid, method: c.req.method, path: c.req.path, status: c.res.status, ms: Math.round(performance.now() - t0) }));
  });
  app.use('/api/*', bodyLimit({ maxSize: 2 * 1024 * 1024, onError: (c) => c.json({ error: { code: 'too_large', message: 'Body too large' } }, 413) }));
  app.use('/api/*', async (c, next) => {
    // Provider webhooks are server-to-server and authenticated by signature instead of a browser session.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && !c.req.path.startsWith('/api/v1/webhooks/') && !c.req.path.startsWith('/api/v1/public/') && c.req.path !== '/api/v1/sso/consume') {   // the one-time token in the form is the credential here
      const origin = c.req.header('origin');
      // A script or agent that sends its own key in the Authorization header (and no browser cookie) cannot be tricked by another site, so it needs no CSRF header.
      const keyed = /^Bearer sk_/.test(c.req.header('authorization') ?? '') && !getCookie(c, SESSION_COOKIE);
      if (!keyed && (c.req.header('x-requested-with') !== 'schoolkick' || (origin && new URL(origin).host !== c.req.header('host'))))
        throw new ApiError(403, 'csrf', 'Cross-site request blocked');
    }
    await next();
  });
  app.onError((e, c) => {
    if (e instanceof ApiError) return c.json({ error: { code: e.code, message: e.message, ...e.extra } }, e.status);
    if ((e as { code?: string }).code === '23505') return c.json({ error: { code: 'duplicate', message: 'That already exists. Refresh and check.' } }, 409); // lost a race on a unique rule
    console.error(JSON.stringify({ level: 'error', path: c.req.path, msg: e.message }));
    return c.json({ error: { code: 'internal', message: 'Something went wrong on our side. Try again.' } }, 500);
  });

  const pub = (method: 'get' | 'post', path: string, summary: string, h: (x: PublicCtx) => Promise<Out>) => {
    routes.push({ method, path, summary, access: 'public' });
    app[method](`/api/v1${path}`, async (c) => reply(c, await h({ c, db, ip: ip(c), body: body(c) })));
  };

  const secure = (method: 'get' | 'post' | 'put', path: string, roles: Role[], summary: string, h: (x: Ctx) => Promise<Out>) => {
    routes.push({ method, path, summary, access: roles });
    app[method](`/api/v1${path}`, async (c) => {
      const token = getCookie(c, SESSION_COOKIE);
      const bearer = /^Bearer (sk_[A-Za-z0-9_-]{20,})$/.exec(c.req.header('authorization') ?? '')?.[1];
      const viaKey = !token && bearer ? await principalForKey(db, bearer) : null;
      const p = viaKey ?? (token ? await principalFor(db, token) : null);
      if (!p) throw new ApiError(401, 'unauthenticated', bearer && !token ? 'That API key is not valid, has been revoked, or has no admin scope' : 'Sign in to continue');
      if (viaKey) {
        if (!(await keyLimit(viaKey.keyId))) throw new ApiError(429, 'rate_limited', 'This key is sending too many requests. Slow down.');
        // A key can run the school but cannot mint more keys or change anyone's sign-in security: those stay with a person at a screen.
        if (/^\/api\/v1\/(api-keys|auth\/)/.test(c.req.path)) throw new ApiError(403, 'forbidden', 'API keys cannot manage keys or sign-in security. Do that in the app.');
      }
      if (roles.length && !roles.some((r) => p.roles.includes(r))) throw new ApiError(403, 'forbidden', 'Your role cannot do this');
      // When REQUIRE_STAFF_MFA=1, staff roles must enrol a second factor before using anything except the security endpoints.
      if (opts.requireStaffMfa && !p.mfaEnabled && p.roles.some((r) => r !== 'guardian' && r !== 'teacher' && r !== 'learner') && !c.req.path.startsWith('/api/v1/auth/'))
        throw new ApiError(403, 'mfa_setup_required', 'Set up two-step sign-in (Account > Security) to continue');
      // One transaction per request: the action and its audit entry commit or roll back together.
      const later: (() => Promise<unknown>)[] = [];
      const out = await scoped(db, p.tenantId, async (q) => {
        const staff = p.roles.includes('owner') || p.roles.includes('registrar');
        const audit: Ctx['audit'] = (action, entity, id, meta = {}) =>
          q.query('insert into audit_events (tenant_id, actor_id, action, entity, entity_id, meta) values ($1,$2,$3,$4,$5,$6)', [p.tenantId, p.userId, action, entity ?? null, id ?? null, meta]);
        if (viaKey) await q.query('update api_keys set last_used_at = now(), use_count = use_count + 1 where id = $1', [viaKey.keyId]);
        const res = reply(c, await h({ c, ip: ip(c), body: body(c), p, q, staff, audit, param: (n) => c.req.param(n) ?? '', qs: (n) => c.req.query(n), after: (fn) => { later.push(fn); } }));
        if (viaKey) await q.query('insert into api_key_log (tenant_id, key_id, method, path, status) values ($1,$2,$3,$4,$5)', [p.tenantId, viaKey.keyId, c.req.method, c.req.path.slice(0, 200), res.status]);
        return res;
      }, p.campusId);
      for (const fn of later) void fn().catch((e) => console.error(JSON.stringify({ level: 'error', path: c.req.path, msg: String(e?.message ?? e).slice(0, 200) })));
      return out;
    });
  };

  /** Extra OpenAPI detail for a route: request and response schemas, parameters, and which credential it takes. */
  type Doc = { request?: { schema?: object; contentType?: string; required?: boolean }; response?: { status?: string; schema?: object; contentType?: string; description?: string }; query?: Record<string, { description: string; schema?: object }>; auth?: 'key' | 'none' | 'session' };
  const docs = new Map<string, Doc>();
  const describe = (method: 'get' | 'post' | 'put', path: string, d: Doc) => { docs.set(`${method} ${path}`, d); };
  const extraPaths: Record<string, Record<string, unknown>> = {};          // routes registered straight on the app (such as /mcp) that are not in `routes`
  const document = (path: string, method: string, op: Record<string, unknown>) => { (extraPaths[path] ??= {})[method] = op; };

  const openapi = () => {
    const paths: Record<string, Record<string, unknown>> = {};
    const error = { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };
    for (const r of routes) {
      const key = '/api/v1' + r.path.replace(/:(\w+)/g, '{$1}');
      const d = docs.get(`${r.method} ${r.path}`);
      const auth = d?.auth ?? (r.access === 'public' ? (r.path.startsWith('/public/') ? 'key' : 'none') : 'session');
      const op: Record<string, any> = {
        summary: r.summary,
        security: auth === 'key' ? [{ bearerKey: [] }] : auth === 'none' ? [] : [{ session: [] }, { bearerKey: [] }],
        'x-roles': r.access === 'public' ? 'public' : r.access.length ? r.access : 'any signed-in user',
        responses: { [d?.response?.status ?? '200']: d?.response ? { description: d.response.description ?? 'OK', ...(d.response.schema ? { content: { [d.response.contentType ?? 'application/json']: { schema: d.response.schema } } } : {}) } : { description: 'OK' }, ...(auth === 'none' ? {} : { '401': error, '403': error }), ...(r.path.startsWith('/public/') ? { '400': error, '429': error } : {}) },
      };
      const params = [...[...r.path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } })), ...Object.entries(d?.query ?? {}).map(([name, q]) => ({ name, in: 'query', description: q.description, schema: q.schema ?? { type: 'string' } }))];
      if (params.length) op.parameters = params;
      if (d?.request) op.requestBody = { required: d.request.required ?? true, content: { [d.request.contentType ?? 'application/json']: { schema: d.request.schema ?? { type: 'object' } } } };
      (paths[key] ??= {})[r.method] = op;
    }
    for (const [path, ms] of Object.entries(extraPaths)) paths[path] = { ...(paths[path] ?? {}), ...ms };
    return { openapi: '3.1.0', info: { title: 'SchoolKick API', version: '0.3.0', description: 'The signed-in app API uses the session cookie (or an admin-scope key). The /public routes take an API key made in Website and AI. Errors are always { error: { code, message } }.' }, paths,
      components: { securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: SESSION_COOKIE }, bearerKey: { type: 'http', scheme: 'bearer', description: 'An API key (sk_...) from Website and AI. What it may do depends on its scopes.' } },
        schemas: { Error: { type: 'object', required: ['error'], properties: { error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' } }, additionalProperties: true } } } } } };
  };
  pub('get', '/openapi.json', 'OpenAPI description of this API', async ({ c }) => c.json(openapi()));

  return { app, routes, pub, secure, describe, document, clientIp: ip };
}
export type Kernel = ReturnType<typeof createKernel>;
