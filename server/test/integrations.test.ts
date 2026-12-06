import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';
import { deliverWebhooks, verifySignature } from '../src/modules/integrations.ts';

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
const withKey = (key: string, method = 'GET', body?: unknown) => env.app.request(`http://localhost${A}${method === 'GET' ? '' : ''}`, { method });
const call = async (key: string, method: string, path: string, body?: unknown) => {
  const res = await env.app.request(`http://localhost${A}${path}`, { method, headers: { authorization: `Bearer ${key}`, host: 'localhost', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) as any };
};
void withKey;

describe('API keys', () => {
  it('only reach their granted scopes, can be rotated and revoked, and are logged per key', async () => {
    const o = await school('keys');
    await o.post(`${A}/learners`, { name: 'Asha Rao', externalId: 'S1' });
    const k = (await o.post(`${A}/api-keys`, { name: 'Website', scopes: ['enquiries:write'] })).data;
    assert.equal((await o.post(`${A}/api-keys`, { name: 'Bad', scopes: ['everything'] })).status, 400);
    assert.equal((await call(k.secret, 'GET', '/public/learners')).status, 403, 'no learners:read scope');
    assert.equal((await call(k.secret, 'POST', '/public/enquiries', { name: 'Mrs Rao', email: 'rao@x.test', message: 'Fees?' })).status, 201);
    assert.equal((await call(k.secret, 'POST', '/public/enquiries', { name: 'No contact' })).status, 400);
    assert.equal((await call('sk_' + 'x'.repeat(30), 'GET', '/public/learners')).status, 401);
    const reader = (await o.post(`${A}/api-keys`, { name: 'Reader', scopes: ['learners:read'] })).data;
    const list = await call(reader.secret, 'GET', '/public/learners');
    assert.equal(list.data.learners.length, 1);
    assert.equal((await call(reader.secret, 'POST', '/public/enquiries', { name: 'x y', email: 'a@b.co' })).status, 403);
    const log = (await o.get(`${A}/api-keys/${k.id}/log`)).data.calls;
    assert.deepEqual(log.map((c: any) => c.status).sort(), [200, 400, 403]);
    const rot = (await o.post(`${A}/api-keys/${reader.id}/rotate`)).data;
    assert.equal((await call(reader.secret, 'GET', '/public/learners')).status, 401, 'old secret dead at once');
    assert.equal((await call(rot.secret, 'GET', '/public/learners')).status, 200);
    await o.post(`${A}/api-keys/${reader.id}/revoke`);
    assert.equal((await call(rot.secret, 'GET', '/public/learners')).status, 401);
    assert.ok(!JSON.stringify((await o.get(`${A}/api-keys`)).data).includes(rot.secret));
    const other = await school('keys2');
    assert.equal((await call(k.secret, 'POST', '/public/enquiries', { name: 'Again x', phone: '99999' })).status, 201);
    assert.equal((await other.get(`${A}/enquiries`)).data.enquiries.length, 0, 'enquiries stay in their own school');
    assert.equal((await o.get(`${A}/enquiries`)).data.enquiries.length, 2);
  });
  it('takes website form posts, ignores bots, and rate-limits', async () => {
    const o = await school('form');
    const f = (await o.post(`${A}/enquiry-form`)).data;
    assert.match(f.html, /embed\/enquiry/);
    const post = (fields: Record<string, string>, ip = '9.9.9.9') => env.app.request(`http://localhost/embed/enquiry/${f.token}`, { method: 'POST', headers: { host: 'localhost', 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ip }, body: new URLSearchParams(fields).toString() });
    assert.equal((await post({ name: 'Mrs Rao', email: 'rao@x.test' })).status, 200);
    assert.equal((await post({ name: 'Bot Bot', email: 'b@x.test', website: 'http://spam' })).status, 200);
    assert.equal((await o.get(`${A}/enquiries`)).data.enquiries.length, 1, 'honeypot hit is not stored');
    assert.equal((await post({ name: 'No contact' })).status, 400);
    for (let i = 0; i < 6; i++) await post({ name: 'Flood', email: 'f@x.test' }, '8.8.8.8');
    assert.equal((await post({ name: 'Flood', email: 'f@x.test' }, '8.8.8.8')).status, 429);
    await o.post(`${A}/enquiry-form/disable`);
    assert.equal((await post({ name: 'Late one', email: 'l@x.test' }, '7.7.7.7')).status, 404);
  });
});

describe('webhooks', () => {
  it('signs deliveries, retries with backoff, parks dead ones, and refuses private targets', async () => {
    const o = await school('hooks');
    assert.equal((await o.post(`${A}/webhooks`, { url: 'http://example.com/h', events: ['enquiry.created'] })).status, 400);
    assert.equal((await o.post(`${A}/webhooks`, { url: 'https://127.0.0.1/h', events: ['enquiry.created'] })).status, 400);
    assert.equal((await o.post(`${A}/webhooks`, { url: 'https://192.168.1.5/h', events: ['enquiry.created'] })).status, 400);
    const ep = (await o.post(`${A}/webhooks`, { url: 'https://203.0.113.9/hook', events: ['enquiry.created'] })).data;
    const kr = await o.post(`${A}/api-keys`, { name: 'Hooks key', scopes: ['enquiries:write'] }); const k = kr.data;
    await call(k.secret, 'POST', '/public/enquiries', { name: 'Mrs Rao', email: 'rao@x.test' });
    const seen: { sig: string; body: string }[] = [];
    let fail = true;
    const fake = (async (_u: string, init: any) => { seen.push({ sig: init.headers['x-schoolkick-signature'], body: init.body }); return { ok: !fail, status: fail ? 500 : 200 } as Response; }) as unknown as typeof fetch;
    let t = new Date();
    assert.equal((await deliverWebhooks(env.db, fake, t)).retried, 1);
    assert.equal((await deliverWebhooks(env.db, fake, t)).retried, 0, 'not due again until its backoff passes');
    assert.ok(verifySignature(ep.secret, seen[0]!.sig, seen[0]!.body), 'signature verifies with the secret');
    assert.ok(!verifySignature('whsec_wrong', seen[0]!.sig, seen[0]!.body));
    assert.ok(!seen[0]!.body.includes('rao@x.test'), 'payload carries ids only');
    for (let i = 0; i < 4; i++) { t = new Date(t.getTime() + 13 * 3600_000); await deliverWebhooks(env.db, fake, t); }
    t = new Date(t.getTime() + 13 * 3600_000);
    assert.equal((await deliverWebhooks(env.db, fake, t)).dead, 1);
    const dead = (await o.get(`${A}/webhooks/dead`)).data.deliveries;
    assert.equal(dead.length, 1);
    fail = false;
    await o.post(`${A}/webhooks/deliveries/${dead[0].id}/retry`);
    assert.equal((await deliverWebhooks(env.db, fake, new Date(t.getTime() + 1000))).delivered, 1);
    assert.equal((await o.get(`${A}/webhooks`)).data.endpoints[0].delivered, 1);
  });
});
