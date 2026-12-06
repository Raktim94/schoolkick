import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { buildApp } from '../src/app.ts';
import { deliverDue } from '../src/notify.ts';
import type { Pusher } from '../src/push.ts';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
let app: ReturnType<typeof buildApp>;
const mails: string[] = [], pushes: { endpoint: string; body: string }[] = [];
let gone = false;
const mailer = { configured: true, send: async (to: string) => { mails.push(to); } };
const pusher: Pusher = { configured: true, publicKey: 'BPublicKeyForTests', send: async (s, payload) => { if (gone) return { gone: true }; pushes.push({ endpoint: s.endpoint, body: payload.title + payload.body }); return { gone: false }; } };
before(async () => { env = await freshApp(); app = buildApp(env.db, { mailer, pusher, siteUrl: 'https://s.test', payments: { sandbox: true, webhookSecret: 'x' } }); });
after(async () => { await env.close(); });

const sub = (n: number) => ({ endpoint: `https://push.example.test/send/${n}`, keys: { p256dh: 'p'.repeat(40), auth: 'a'.repeat(16) } });

describe('web push', () => {
  it('stores a subscription per browser, pushes a generic notice, drops dead browsers, and works with email off', async () => {
    const o = client(app);
    await o.post('/api/v1/tenants', { institution: 'Push School', name: 'Owner', email: 'o@p.test', password: PW, timezone: 'Asia/Kolkata' });
    const cls = (await o.post('/api/v1/classes', { name: '5A' })).data.id;
    const kid = (await o.post('/api/v1/learners', { name: 'Asha Rao', externalId: 'A1' })).data.id;
    await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: kid });
    await o.post('/api/v1/users', { email: 'g@p.test', name: 'Guardian', password: PW, roles: ['guardian'] });
    await o.post(`/api/v1/learners/${kid}/guardians`, { email: 'g@p.test' });
    const g = client(app); await g.post('/api/v1/auth/login', { email: 'g@p.test', password: PW });

    assert.deepEqual((await g.get('/api/v1/me/push')).data, { available: true, publicKey: 'BPublicKeyForTests', subscriptions: 0 });
    assert.equal((await g.post('/api/v1/me/push', { endpoint: 'http://insecure.test/x', keys: sub(1).keys })).status, 400, 'https endpoints only');
    assert.equal((await g.post('/api/v1/me/push', sub(1))).status, 200);
    assert.equal((await g.post('/api/v1/me/push', sub(1))).status, 200, 'repeat is an update, not a second row');
    assert.equal((await g.get('/api/v1/me/push')).data.subscriptions, 1);

    const mark = (status: string, reason?: string) => o.put(`/api/v1/classes/${cls}/attendance`, { marks: [{ learnerId: kid, status, ...(reason && { reason }) }] });
    await mark('absent');
    const r = await deliverDue(env.db, mailer, 'https://s.test', new Date(), 25, pusher);
    assert.equal(r.sent, 1);
    assert.equal(mails.length, 1); assert.equal(pushes.length, 1);
    assert.ok(!/Asha|Rao|absent/i.test(pushes[0]!.body), 'no learner details in the push');

    // email off, push still on: the notice goes by push only
    await g.put('/api/v1/me/notification-preferences', { emailEnabled: false });
    await mark('present', 'fix one');
    assert.equal((await deliverDue(env.db, mailer, 'https://s.test', new Date(), 25, pusher)).sent, 1);
    assert.equal(mails.length, 1); assert.equal(pushes.length, 2);

    // a browser the push service reports as gone is removed, and with email off the notice is skipped
    gone = true;
    await mark('absent', 'fix two');
    const r2 = await deliverDue(env.db, mailer, 'https://s.test', new Date(), 25, pusher);
    assert.equal(r2.skipped, 1, 'email is off and the only browser is gone');
    assert.equal((await g.get('/api/v1/me/push')).data.subscriptions, 0);
    gone = false;

    // another person cannot take over someone's endpoint, and unsubscribing is per user
    await g.post('/api/v1/me/push', sub(2));
    const o2 = client(app); await o2.post('/api/v1/auth/login', { email: 'o@p.test', password: PW });
    await o2.post('/api/v1/me/push', sub(2));
    assert.equal((await o2.get('/api/v1/me/push')).data.subscriptions, 0, 'the endpoint stays with its first owner');
    assert.equal((await g.post('/api/v1/me/push/unsubscribe', {})).status, 200);
    assert.equal((await g.get('/api/v1/me/push')).data.subscriptions, 0);
  });
  it('reports push as unavailable when no keys are configured', async () => {
    const plain = buildApp(env.db, { mailer, siteUrl: 'https://s.test', payments: { sandbox: true, webhookSecret: 'x' } });
    const o = client(plain);
    await o.post('/api/v1/tenants', { institution: 'No Push', name: 'Owner', email: 'o@np.test', password: PW, timezone: 'Asia/Kolkata' });
    assert.deepEqual((await o.get('/api/v1/me/push')).data, { available: false, publicKey: null, subscriptions: 0 });
    assert.equal((await o.post('/api/v1/me/push', sub(3))).status, 409);
  });
});
