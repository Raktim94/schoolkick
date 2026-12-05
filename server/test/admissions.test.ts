import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('admissions', () => {
  it('runs enquiry to enrolment with capacity, waitlist, checklist, duplicates, one-time conversion and erasure', async () => {
    const o = client(env.app), other = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Admit School', name: 'Owner Person', email: 'o@a.test', password: PW });
    await other.post('/api/v1/tenants', { institution: 'Other School', name: 'Owner Two', email: 'o@a2.test', password: PW });
    await o.post('/api/v1/users', { email: 't@a.test', name: 'Teacher One', password: PW, roles: ['teacher'] });
    await o.post('/api/v1/users', { email: 'g@a.test', name: 'Guardian One', password: PW, roles: ['guardian'] });
    const teacher = client(env.app); await teacher.post('/api/v1/auth/login', { email: 't@a.test', password: PW });
    const cls = (await o.post('/api/v1/classes', { name: 'Class 1' })).data.id;
    const prog = (await o.post('/api/v1/admissions/programs', { name: 'Class 1 intake', capacity: 1 })).data.id;
    await o.post(`/api/v1/admissions/programs/${prog}/requirements`, { name: 'Birth certificate' });
    const reqId = (await o.get('/api/v1/admissions/programs')).data.programs[0].requirements[0].id;
    const apply = (child: string, mail = 'g@a.test') => o.post('/api/v1/admissions/applications', { programId: prog, childName: child, guardianName: 'Guardian One', guardianEmail: mail, state: 'applied' });

    // access control
    assert.equal((await teacher.get('/api/v1/admissions/applications')).status, 403);
    assert.equal((await other.get(`/api/v1/admissions/applications?programId=${prog}`)).data.applications.length, 0);

    const a1 = (await apply('Asha Demo')).data.id;
    assert.equal((await apply('asha  demo')).status, 409, 'double submit, whatever the spacing and case');
    const a2 = (await apply('Ben Demo', 'g2@a.test')).data.id;

    // checklist gates review; verified documents are tracked without storing files
    assert.equal((await o.post(`/api/v1/admissions/applications/${a1}/transition`, { to: 'review' })).status, 409);
    assert.equal((await o.put(`/api/v1/admissions/applications/${a1}/documents`, { requirementId: reqId, status: 'received' })).status, 200);
    for (const a of [a1]) assert.equal((await o.post(`/api/v1/admissions/applications/${a}/transition`, { to: 'review' })).status, 200);
    await o.put(`/api/v1/admissions/applications/${a2}/documents`, { requirementId: reqId, status: 'received' });
    await o.post(`/api/v1/admissions/applications/${a2}/transition`, { to: 'review' });
    assert.equal((await o.post(`/api/v1/admissions/applications/${a1}/transition`, { to: 'accepted' })).status, 409, 'cannot skip the offer');

    // one seat: first offer works, second must wait, and the waitlist feeds the freed seat
    assert.equal((await o.post(`/api/v1/admissions/applications/${a1}/transition`, { to: 'offered' })).status, 200);
    assert.equal((await o.post(`/api/v1/admissions/applications/${a2}/transition`, { to: 'offered' })).data.error.code, 'no_seat');
    assert.equal((await o.post(`/api/v1/admissions/applications/${a2}/transition`, { to: 'waitlisted' })).status, 200);
    assert.equal((await o.post(`/api/v1/admissions/programs/${prog}/promote`)).status, 409);
    assert.equal((await o.post(`/api/v1/admissions/applications/${a1}/transition`, { to: 'withdrawn', note: 'Family moved' })).status, 200);
    assert.equal((await o.post(`/api/v1/admissions/programs/${prog}/promote`)).data.id, a2);
    assert.equal((await o.post(`/api/v1/admissions/applications/${a2}/transition`, { to: 'accepted' })).status, 200);

    // conversion: duplicate-person review, nothing created on failure, then exactly once
    await o.post('/api/v1/learners', { name: 'ben demo', externalId: 'EXISTING' });
    const before = Number((await env.db.query('select count(*) from learners')).rows[0].count);
    assert.equal((await o.post(`/api/v1/admissions/applications/${a2}/enrol`, { classId: '00000000-0000-0000-0000-000000000000' })).status, 404);
    assert.equal((await o.post(`/api/v1/admissions/applications/${a2}/enrol`, { classId: cls })).data.error.code, 'possible_duplicate');
    assert.equal(Number((await env.db.query('select count(*) from learners')).rows[0].count), before, 'failed conversions leave nothing behind');
    const done = await o.post(`/api/v1/admissions/applications/${a2}/enrol`, { classId: cls, confirmNotDuplicate: true });
    assert.equal(done.status, 201);
    const again = await o.post(`/api/v1/admissions/applications/${a2}/enrol`, { classId: cls, confirmNotDuplicate: true });
    assert.equal(again.data.repeated, true); assert.equal(again.data.learnerId, done.data.learnerId);
    assert.equal(Number((await env.db.query('select count(*) from learners')).rows[0].count), before + 1);
    assert.equal(Number((await env.db.query('select count(*) from enrollments where learner_id = $1', [done.data.learnerId])).rows[0].count), 1);

    // history is kept, withdrawn applications can be re-submitted, and erasure removes personal details but not the trail
    const detail = (await o.get(`/api/v1/admissions/applications/${a1}`)).data;
    assert.ok(detail.events.some((e: any) => e.to === 'withdrawn' && e.note === 'Family moved'));
    assert.equal((await apply('Asha Demo')).status, 201, 'a withdrawn applicant may apply again');
    await env.db.query(`update applications set retain_until = '2020-01-01' where id = $1`, [a1]);
    assert.equal((await o.post('/api/v1/admissions/purge')).data.erased, 1);
    const erased = (await o.get(`/api/v1/admissions/applications/${a1}`)).data;
    assert.equal(erased.application.child, null); assert.equal(erased.application.guardianEmail, null); assert.ok(erased.events.length >= 3);
  });
});
