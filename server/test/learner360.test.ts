import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('learner 360', () => {
  it('gathers one learner, keeps notes append-only, scopes teachers to their classes and hides money from them', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'L360 School', name: 'Owner', email: 'o@l.test', password: PW, timezone: 'Asia/Kolkata' });
    const mine = (await o.post('/api/v1/classes', { name: '6A' })).data.id, other = (await o.post('/api/v1/classes', { name: '6B' })).data.id;
    const kid = (await o.post('/api/v1/learners', { name: 'Asha Rao', externalId: 'A1' })).data.id;
    const stranger = (await o.post('/api/v1/learners', { name: 'Ben Roy', externalId: 'B1' })).data.id;
    await o.post(`/api/v1/classes/${mine}/enrollments`, { learnerId: kid }); await o.post(`/api/v1/classes/${other}/enrollments`, { learnerId: stranger });
    await o.post('/api/v1/users', { email: 't@l.test', name: 'Tara', password: PW, roles: ['teacher'] });
    const tid = (await o.get('/api/v1/users')).data.users.find((u: any) => u.email === 't@l.test').id;
    await o.post(`/api/v1/classes/${mine}/teachers`, { userId: tid });
    await o.put(`/api/v1/classes/${mine}/attendance`, { marks: [{ learnerId: kid, status: 'present' }] });
    await o.post('/api/v1/fees/invoices', { learnerId: kid, description: 'Fee', kind: 'tuition', amountMinor: 5000, dueDate: '2999-01-01' });

    assert.equal((await o.put(`/api/v1/learners/${kid}/profile`, { dob: '2999-01-01' })).status, 400, 'future date of birth refused');
    assert.equal((await o.put(`/api/v1/learners/${kid}/profile`, { dob: '2014-05-02', gender: 'female', medicalAlert: 'Peanut allergy' })).status, 200);
    assert.equal((await o.post(`/api/v1/learners/${kid}/notes`, { category: 'pastoral', body: 'Settled well.' })).status, 201);
    assert.equal((await o.post(`/api/v1/learners/${kid}/notes`, { category: 'nonsense', body: 'x' })).status, 400);

    const full = (await o.get(`/api/v1/learners/${kid}/360`)).data;
    assert.equal(full.profile.medicalAlert, 'Peanut allergy');
    assert.equal(full.attendance.present, 1);
    assert.deepEqual(full.fees.map((f: any) => [f.billedMinor, f.dueMinor]), [[5000, 5000]]);
    assert.equal(full.notes.length, 1);

    const t = client(env.app);
    await t.post('/api/v1/auth/login', { email: 't@l.test', password: PW });
    const tv = await t.get(`/api/v1/learners/${kid}/360`);
    assert.equal(tv.status, 200); assert.equal(tv.data.fees, undefined, 'teachers never see fees');
    assert.equal((await t.get(`/api/v1/learners/${stranger}/360`)).status, 404, 'not in a class they teach');
    assert.equal((await t.put(`/api/v1/learners/${kid}/profile`, { gender: 'male' })).status, 403, 'teachers cannot edit the profile');
    assert.equal((await t.post(`/api/v1/learners/${kid}/notes`, { body: 'Great effort in maths.' })).status, 201);
    await assert.rejects(env.db.query('update learner_notes set body = $1', ['x']), /append-only/);
  });
});
