import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('learner portal', () => {
  it('needs guardian consent for under-13s, shows only the learner’s own data, never fees, and stops when switched off', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Portal School', name: 'Owner', email: 'o@p.test', password: PW, timezone: 'Asia/Kolkata' });
    const cls = (await o.post('/api/v1/classes', { name: '6A' })).data.id;
    const kid = (await o.post('/api/v1/learners', { name: 'Asha Rao', externalId: 'A1' })).data.id, other = (await o.post('/api/v1/learners', { name: 'Ben', externalId: 'B1' })).data.id;
    for (const l of [kid, other]) await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: l });
    await o.post('/api/v1/users', { email: 'mum@p.test', name: 'Mum', password: PW, roles: ['guardian'] });
    const mumId = (await o.get('/api/v1/users')).data.users.find((u: any) => u.email === 'mum@p.test').id;
    await o.post(`/api/v1/learners/${kid}/guardians`, { email: 'mum@p.test' });
    await o.post('/api/v1/fees/invoices', { learnerId: kid, description: 'Fee', kind: 'tuition', amountMinor: 5000, dueDate: '2999-01-01' });

    assert.equal((await o.post('/api/v1/users', { email: 'x@p.test', name: 'X', password: PW, roles: ['learner'] })).status, 400, 'cannot be created without a learner record');
    assert.equal((await o.post(`/api/v1/learners/${kid}/portal-account`, { email: 'asha@p.test', password: PW })).data.error.code, 'consent_required', 'no date of birth recorded');
    await o.put(`/api/v1/learners/${kid}/profile`, { dob: '2016-01-01' });
    assert.equal((await o.post(`/api/v1/learners/${kid}/portal-account`, { email: 'asha@p.test', password: PW, guardianConsentUserId: (await o.get('/api/v1/users')).data.users.find((u: any) => u.email === 'o@p.test').id })).status, 409, 'consent from someone not linked is refused');
    assert.equal((await o.post(`/api/v1/learners/${kid}/portal-account`, { email: 'asha@p.test', password: PW, guardianConsentUserId: mumId })).status, 201);
    assert.equal((await o.post(`/api/v1/learners/${kid}/portal-account`, { email: 'again@p.test', password: PW, guardianConsentUserId: mumId })).status, 409, 'one sign-in per learner');

    // A learner over 13 needs no consent.
    await o.put(`/api/v1/learners/${other}/profile`, { dob: '2008-01-01' });
    assert.equal((await o.post(`/api/v1/learners/${other}/portal-account`, { email: 'ben@p.test', password: PW })).data.needsConsent, false);

    const a = client(env.app); assert.equal((await a.post('/api/v1/auth/login', { email: 'asha@p.test', password: PW })).status, 200);
    const me = (await a.get('/api/v1/learner/me')).data;
    assert.equal(me.learner.name, 'Asha Rao'); assert.deepEqual(me.classes.map((c: any) => c.name), ['6A']);
    await o.post('/api/v1/homework', { classId: cls, title: 'Read ch 3', dueOn: '2999-01-01' });
    assert.equal((await a.get('/api/v1/learner/homework')).data.homework.length, 1);
    assert.equal((await a.get('/api/v1/learner/notices')).status, 200);
    for (const staffOnly of ['/api/v1/fees/invoices', '/api/v1/learners', '/api/v1/users', '/api/v1/learners/' + kid + '/360', '/api/v1/guardian/fees', '/api/v1/homework'])
      assert.equal([401, 403].includes((await a.get(staffOnly)).status), true, `${staffOnly} is closed to learners`);
    assert.equal((await a.get('/api/v1/session')).data.me.mfaSetupRequired, false, 'learners are not asked for staff MFA');

    // Guardian switches it off: the open session stops working.
    const m = client(env.app); await m.post('/api/v1/auth/login', { email: 'mum@p.test', password: PW });
    assert.equal((await m.post(`/api/v1/learners/${kid}/portal-revoke`)).status, 200);
    assert.equal((await a.get('/api/v1/learner/me')).status, 401, 'session ends at once');
    assert.equal((await client(env.app).post('/api/v1/auth/login', { email: 'asha@p.test', password: PW })).status, 401);
    const ben = client(env.app); await ben.post('/api/v1/auth/login', { email: 'ben@p.test', password: PW });
    assert.equal((await m.post(`/api/v1/learners/${other}/portal-revoke`)).status, 404, 'a guardian cannot switch off someone else’s child');
  });
});
