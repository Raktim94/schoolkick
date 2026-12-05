import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('homework and syllabus', () => {
  it('scopes homework to assigned classes and linked children, notifies generically, keeps status history, reports coverage', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'HW School', name: 'Owner', email: 'o@h.test', password: PW, timezone: 'Asia/Kolkata' });
    const a = (await o.post('/api/v1/classes', { name: '7A' })).data.id, b = (await o.post('/api/v1/classes', { name: '7B' })).data.id;
    const kid = (await o.post('/api/v1/learners', { name: 'Asha', externalId: '1' })).data.id, other = (await o.post('/api/v1/learners', { name: 'Ben', externalId: '2' })).data.id;
    await o.post(`/api/v1/classes/${a}/enrollments`, { learnerId: kid }); await o.post(`/api/v1/classes/${b}/enrollments`, { learnerId: other });
    await o.post('/api/v1/users', { email: 't@h.test', name: 'Tara', password: PW, roles: ['teacher'] });
    await o.post('/api/v1/users', { email: 'g@h.test', name: 'Gita', password: PW, roles: ['guardian'] });
    const users = (await o.get('/api/v1/users')).data.users;
    await o.post(`/api/v1/classes/${a}/teachers`, { userId: users.find((u: any) => u.email === 't@h.test').id });
    await o.post(`/api/v1/learners/${kid}/guardians`, { email: 'g@h.test' });
    const subj = (await o.post('/api/v1/subjects', { name: 'Maths' })).data.id;

    const t = client(env.app); await t.post('/api/v1/auth/login', { email: 't@h.test', password: PW });
    assert.equal((await t.post('/api/v1/homework', { classId: b, title: 'Not mine', dueOn: '2999-01-01' })).status, 403, 'teacher cannot set homework for another class');
    assert.equal((await t.post('/api/v1/homework', { classId: a, title: 'Late', dueOn: '2000-01-01' })).status, 400, 'past due date refused');
    const hw = await t.post('/api/v1/homework', { classId: a, subjectId: subj, title: 'Fractions', dueOn: '2999-01-01', link: 'https://example.com/w.pdf' });
    assert.equal(hw.status, 201);
    assert.equal((await t.post('/api/v1/homework', { classId: a, title: 'Bad', dueOn: '2999-01-01', link: 'javascript:alert(1)' })).status, 400, 'only http(s) links');
    await o.post('/api/v1/homework', { classId: b, title: 'For B', dueOn: '2999-01-01' });

    const q = await env.db.query(`select template, count(*)::int n from notifications where template = 'homework_assigned' group by template`);
    assert.equal(q.rows[0].n, 1, 'only the linked guardian of the class is queued');

    const g = client(env.app); await g.post('/api/v1/auth/login', { email: 'g@h.test', password: PW });
    const mine = (await g.get('/api/v1/guardian/homework')).data.homework;
    assert.deepEqual(mine.map((h: any) => h.title), ['Fractions'], 'a parent sees only their child’s class');
    assert.equal((await g.get('/api/v1/homework')).status, 403);

    assert.equal((await t.put(`/api/v1/homework/${hw.data.id}/status`, { marks: [{ learnerId: kid, status: 'done' }] })).data.saved, 1);
    assert.equal((await t.put(`/api/v1/homework/${hw.data.id}/status`, { marks: [{ learnerId: kid, status: 'done' }] })).data.saved, 0);
    assert.equal((await t.put(`/api/v1/homework/${hw.data.id}/status`, { marks: [{ learnerId: other, status: 'done' }] })).status, 400, 'learner from another class');
    assert.equal((await g.get('/api/v1/guardian/homework')).data.homework[0].status, 'done');
    assert.equal((await t.get('/api/v1/homework')).data.homework.length, 1, 'teacher lists only their class');
    await assert.rejects(env.db.query('delete from homework_status'), /append-only/);

    const u1 = (await t.post('/api/v1/syllabus/units', { classId: a, subjectId: subj, title: 'Number sense' })).data.id;
    await t.post('/api/v1/syllabus/units', { classId: a, subjectId: subj, title: 'Fractions' });
    assert.equal((await t.post('/api/v1/syllabus/units', { classId: a, subjectId: subj, title: 'Fractions' })).status, 409);
    assert.equal((await t.put(`/api/v1/syllabus/units/${u1}/progress`, { percent: 120 })).status, 400);
    await t.put(`/api/v1/syllabus/units/${u1}/progress`, { percent: 40 }); await t.put(`/api/v1/syllabus/units/${u1}/progress`, { percent: 80 });
    const cov = (await o.get('/api/v1/syllabus/coverage')).data.coverage[0];
    assert.equal(cov.percent, 40, 'average of 80 and 0'); assert.deepEqual(cov.teachers, ['Tara']);
    assert.equal((await t.post('/api/v1/lesson-plans', { classId: a, day: '2026-12-10', title: 'Intro to fractions' })).status, 201);
    assert.equal((await t.get('/api/v1/lesson-plans')).data.plans.length, 1);
  });
});
