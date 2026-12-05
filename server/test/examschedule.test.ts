import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('exam schedule and analytics', () => {
  it('refuses clashes for class, room, learner and invigilator; checks capacity; reports analytics from released marks only', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Exam School', name: 'Owner', email: 'o@e.test', password: PW, timezone: 'Asia/Kolkata' });
    const A = (await o.post('/api/v1/classes', { name: '9A' })).data.id, B = (await o.post('/api/v1/classes', { name: '9B' })).data.id;
    const ids: string[] = [];
    for (const n of ['Asha', 'Ben', 'Chitra']) { const id = (await o.post('/api/v1/learners', { name: n, externalId: n })).data.id; ids.push(id); await o.post(`/api/v1/classes/${A}/enrollments`, { learnerId: id }); }
    await o.post(`/api/v1/classes/${B}/enrollments`, { learnerId: ids[0] }); // Asha is in both classes (elective)
    const maths = (await o.post('/api/v1/subjects', { name: 'Maths' })).data.id, sci = (await o.post('/api/v1/subjects', { name: 'Science' })).data.id;
    const small = (await o.post('/api/v1/timetable/rooms', { name: 'Small' })).data.id, big = (await o.post('/api/v1/timetable/rooms', { name: 'Hall' })).data.id;
    await o.put(`/api/v1/rooms/${small}/capacity`, { capacity: 2 }); await o.put(`/api/v1/rooms/${big}/capacity`, { capacity: 50 });
    const ex = (b: object) => o.post('/api/v1/exam-sessions', { name: 'Term exam', day: '2999-03-01', ...b });

    const m = await ex({ classId: A, subjectId: maths, roomId: big, startsAt: '09:00', endsAt: '11:00' });
    assert.equal(m.status, 201);
    assert.equal((await ex({ classId: A, subjectId: sci, startsAt: '10:00', endsAt: '12:00' })).status, 409, 'same class overlapping');
    assert.equal((await ex({ classId: B, subjectId: sci, roomId: big, startsAt: '10:30', endsAt: '12:00' })).status, 409, 'same room overlapping');
    assert.equal((await ex({ classId: A, subjectId: sci, roomId: big, startsAt: '11:00', endsAt: '12:00' })).status, 201, 'back to back is fine');
    const sb = await ex({ classId: B, subjectId: sci, roomId: small, startsAt: '09:30', endsAt: '10:30' });
    assert.equal(sb.status, 201);

    assert.equal((await o.post(`/api/v1/exam-sessions/${m.data.id}/seating`)).data.seated, 3);
    assert.equal((await o.post(`/api/v1/exam-sessions/${m.data.id}/seating`)).status, 409, 'not twice');
    const seats = (await o.get(`/api/v1/exam-sessions/${m.data.id}/seating`)).data.seats;
    assert.deepEqual(seats.map((s: any) => s.name), ['Asha', 'Ben', 'Chitra']);
    assert.equal((await o.post(`/api/v1/exam-sessions/${sb.data.id}/seating`)).status, 409, 'Asha is already sitting maths at that time');

    await o.post('/api/v1/users', { email: 't@e.test', name: 'Tara', password: PW, roles: ['teacher'] });
    const tara = (await o.get('/api/v1/users')).data.users.find((u: any) => u.email === 't@e.test').id;
    assert.equal((await o.post(`/api/v1/exam-sessions/${m.data.id}/invigilators`, { userId: tara })).status, 200);
    assert.equal((await o.post(`/api/v1/exam-sessions/${sb.data.id}/invigilators`, { userId: tara })).status, 409, 'cannot invigilate two at once');
    const t = client(env.app); await t.post('/api/v1/auth/login', { email: 't@e.test', password: PW });
    assert.equal((await t.get('/api/v1/exam-sessions')).data.sessions.length, 1, 'a teacher sees the exam they invigilate');
    assert.equal((await t.post('/api/v1/exam-sessions', { name: 'x', classId: A, subjectId: maths, day: '2999-04-01', startsAt: '09:00', endsAt: '10:00' })).status, 403);

    const tight = await ex({ classId: A, subjectId: sci, roomId: small, day: '2999-03-02', startsAt: '09:00', endsAt: '10:00' });
    assert.equal((await o.post(`/api/v1/exam-sessions/${tight.data.id}/seating`)).status, 409, 'three learners do not fit two seats');

    // Analytics from released marks only.
    const yr = (await o.post('/api/v1/academic/years', { name: 'Y', startsOn: '2026-01-01', endsOn: '2026-12-31' })).data.id;
    const term = (await o.post(`/api/v1/academic/years/${yr}/terms`, { name: 'T1', startsOn: '2026-01-01', endsOn: '2026-06-30' })).data.id;
    const scheme = (await o.post('/api/v1/grading-schemes', { name: 'S', bands: [{ grade: 'A', min: 70 }, { grade: 'B', min: 40 }, { grade: 'C', min: 0 }] })).data.id;
    const asm = (await o.post('/api/v1/assessments', { classId: A, subjectId: maths, schemeId: scheme, termId: term, name: 'T1 test', maxMarks: 100, weight: 100 })).data.id;
    await o.put(`/api/v1/assessments/${asm}/marks`, { entries: [{ learnerId: ids[0], status: 'scored', score: 80 }, { learnerId: ids[1], status: 'scored', score: 30 }, { learnerId: ids[2], status: 'absent' }] });
    assert.equal((await o.get(`/api/v1/analytics/results?classId=${A}&termId=${term}`)).data.current.entries, 0, 'unreleased marks are not counted');
    await o.post(`/api/v1/assessments/${asm}/submit`); await o.post(`/api/v1/assessments/${asm}/approve`); await o.post(`/api/v1/assessments/${asm}/release`);
    const r = (await o.get(`/api/v1/analytics/results?classId=${A}&termId=${term}`)).data.current;
    assert.equal(r.entries, 2); assert.equal(r.passRate, 50); assert.deepEqual(r.gradeDistribution, { A: 1, C: 1 });
    assert.deepEqual(r.subjectAverages, [{ subject: 'Maths', average: 55 }]); assert.equal(r.top[0].name, 'Asha');
  });
});
