import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('content security policy', () => {
  it('lets the static marketing pages run their inline bootstrap scripts, so they hydrate', async () => {
    for (const path of ['/', '/get-started/', '/features/']) {
      const csp = (await client(env.app).get(path)).headers.get('content-security-policy') ?? '';
      assert.match(csp, /script-src 'self' 'unsafe-inline'/, path);
      assert.match(csp, /style-src-attr 'unsafe-inline'/, path); // framework-injected style attributes only; <style> blocks stay hash-only
      assert.match(csp, /frame-ancestors 'none'/, path);
    }
  });
  it('keeps the app and API strict: no inline script allowed', async () => {
    for (const path of ['/app/', '/api/v1/classes', '/api/v1/openapi.json']) {
      const csp = (await client(env.app).get(path)).headers.get('content-security-policy') ?? '';
      assert.doesNotMatch(csp, /unsafe-inline/, path);
      assert.doesNotMatch(csp, /script-src|style-src-attr/, path); // falls back to default-src 'self'
    }
  });
});

describe('HSTS', () => {
  it('is off by default', async () => {
    const r = await client(env.app).raw('GET', '/app/', undefined, { 'x-forwarded-proto': 'https' });
    assert.equal(r.headers.get('strict-transport-security'), null);
  });
  it('is host-scoped and only sent over HTTPS when enabled', async () => {
    const { buildApp } = await import('../src/app.ts');
    const app = buildApp(env.db, { hstsMaxAge: 300 });
    for (const path of ['/', '/app/', '/api/v1/session', '/api/v1/nope']) {
      const r = await client(app).raw('GET', path, undefined, { 'x-forwarded-proto': 'https' });
      assert.equal(r.headers.get('strict-transport-security'), 'max-age=300', path);
    }
    assert.equal((await client(app).get('/app/')).headers.get('strict-transport-security'), null);
  });
});
