import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { buildApp } from '../src/app.ts';
import { deliverDue } from '../src/notify.ts';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>, app: ReturnType<typeof buildApp>;
const sent: string[] = [];
const mailer = { configured: true, send: async (to: string) => { sent.push(to); } };
before(async () => { env = await freshApp(); app = buildApp(env.db, { mailer, payments: { sandbox: true, webhookSecret: 'x' } }); });
after(async () => { await env.close(); });

describe('household permissions', () => {
  it('enforces withdrawal, expiry and restriction everywhere the old link was read, and records who authorised what', async () => {
    const o = client(app);
    await o.post('/api/v1/tenants', { institution: 'House School', name: 'Owner Person', email: 'o@h.test', password: PW, timezone: 'Asia/Kolkata' });
    const cls = (await o.post('/api/v1/classes', { name: '5A' })).data.id;
    const kid = (await o.post('/api/v1/learners', { name: 'Asha Rao', externalId: 'A' })).data.id;
    await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: kid });
    const mk = async (mail: string) => { await o.post('/api/v1/users', { email: mail, name: 'Guardian ' + mail[0], password: PW, roles: ['guardian'] }); const c = client(app); await c.post('/api/v1/auth/login', { email: mail, password: PW }); return c; };
    const mum = await mk('m@h.test'), dad = await mk('d@h.test');
    const grant = (email: string, extra: object = {}) => o.put(`/api/v1/learners/${kid}/household/guardians`, { email, purpose: 'Parent', authorizedBy: 'Admissions form', ...extra });
    assert.equal((await o.put(`/api/v1/learners/${kid}/household/guardians`, { email: 'm@h.test' })).status, 400, 'purpose and authoriser are required');
    assert.equal((await grant('m@h.test')).status, 200); assert.equal((await grant('d@h.test')).status, 200);
    await o.put(`/api/v1/classes/${cls}/attendance`, { marks: [{ learnerId: kid, status: 'absent' }] });          // queues a notice for both
    const inv = (await o.post('/api/v1/fees/invoices', { learnerId: kid, description: 'Fee', kind: 'tuition', amountMinor: 1000, dueDate: '2999-01-01' })).data.id;
    assert.equal((await mum.get('/api/v1/guardian/fees')).data.invoices.length, 1);

    // withdraw dad: his open session loses access at once, and his queued email is skipped
    assert.equal((await o.post(`/api/v1/learners/${kid}/household/withdraw`, { userId: (await env.db.query(`select id from users where email = 'd@h.test'`)).rows[0].id, reason: 'Custody order received' })).status, 200);
    assert.equal((await dad.get('/api/v1/guardian/fees')).data.invoices.length, 0);
    sent.length = 0;
    await deliverDue(env.db, mailer, 'https://s.test');
    assert.deepEqual(sent, ['m@h.test']);
    // mum is untouched; a restricted contact is recorded but never gets access
    assert.equal((await mum.get('/api/v1/guardian/fees')).data.invoices.length, 1);
    assert.equal((await grant('d@h.test', { kind: 'restricted' })).status, 200);
    assert.equal((await dad.get('/api/v1/guardian/fees')).data.invoices.length, 0);
    // a grant that has not started yet, and one that has ended, give nothing
    assert.equal((await grant('d@h.test', { startsOn: '2999-01-01' })).status, 200);
    assert.equal((await dad.get('/api/v1/guardian/fees')).data.invoices.length, 0);
    assert.equal((await grant('d@h.test', { startsOn: '2020-01-01', endsOn: '2020-12-31' })).status, 200);
    assert.equal((await dad.get('/api/v1/guardian/fees')).data.invoices.length, 0);
    assert.equal((await grant('d@h.test', { startsOn: '2020-01-01', endsOn: '2999-12-31' })).status, 200);
    assert.equal((await dad.get('/api/v1/guardian/fees')).data.invoices.length, 1);
    // payer-only flag still works through the view
    assert.equal((await grant('d@h.test', { canPay: false })).status, 200);

    const h = (await o.get(`/api/v1/learners/${kid}/household`)).data;
    assert.ok(h.history.length >= 6 && h.history.some((x: any) => x.change === 'withdraw' && /Custody/.test(x.note)) && h.history.every((x: any) => x.authorizedBy));
    assert.equal(h.grants.find((g: any) => g.email === 'd@h.test').inForce, true);
    await assert.rejects(env.db.query('update guardianship_history set note = null'));
    void inv;
  });
  it('keeps emergency contacts narrow: staff only, future retention date, erased on removal, other schools blind', async () => {
    const o = client(app), other = client(app);
    await o.post('/api/v1/tenants', { institution: 'Contacts School', name: 'Owner Person', email: 'o@c.test', password: PW });
    await other.post('/api/v1/tenants', { institution: 'Other School', name: 'Owner Two', email: 'o@c2.test', password: PW });
    const kid = (await o.post('/api/v1/learners', { name: 'Ben Rao', externalId: 'B' })).data.id;
    await o.post('/api/v1/users', { email: 't@c.test', name: 'Teacher One', password: PW, roles: ['teacher'] });
    const t = client(app); await t.post('/api/v1/auth/login', { email: 't@c.test', password: PW });
    assert.equal((await t.get(`/api/v1/learners/${kid}/household`)).status, 403);
    assert.equal((await other.get(`/api/v1/learners/${kid}/household`)).status, 404);
    assert.equal((await o.post(`/api/v1/learners/${kid}/emergency-contacts`, { name: 'Uncle Raj', relationship: 'Uncle', phone: '+91 98765 43210', retainUntil: '2020-01-01' })).status, 400);
    const c = await o.post(`/api/v1/learners/${kid}/emergency-contacts`, { name: 'Uncle Raj', relationship: 'Uncle', phone: '+91 98765 43210', retainUntil: '2999-01-01' });
    assert.equal(c.status, 201);
    assert.equal((await o.get(`/api/v1/learners/${kid}/household`)).data.emergencyContacts[0].phone, '+91 98765 43210');
    assert.equal((await o.post(`/api/v1/emergency-contacts/${c.data.id}/remove`, { reason: 'Family request' })).status, 200);
    assert.deepEqual((await o.get(`/api/v1/learners/${kid}/household`)).data.emergencyContacts, []);
    assert.equal((await env.db.query('select phone from emergency_contacts where id = $1', [c.data.id])).rows[0].phone, null);
  });
});
