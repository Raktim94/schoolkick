import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('college academics', () => {
  it('enforces prerequisites, seats and credit limits; computes GPA/CGPA, backlogs and degree audit; keeps grade history', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Uni', name: 'Owner', email: 'o@u.test', password: PW, timezone: 'Asia/Kolkata' });
    const yr = (await o.post('/api/v1/academic/years', { name: 'Y1', startsOn: '2026-01-01', endsOn: '2026-12-31' })).data.id;
    const t1 = (await o.post(`/api/v1/academic/years/${yr}/terms`, { name: 'Sem 1', startsOn: '2026-01-01', endsOn: '2026-06-30' })).data.id;
    const t2 = (await o.post(`/api/v1/academic/years/${yr}/terms`, { name: 'Sem 2', startsOn: '2026-07-01', endsOn: '2026-12-31' })).data.id;
    const prog = (await o.post('/api/v1/college/programmes', { name: 'BSc CS', durationTerms: 6, creditsRequired: 10, maxCreditsPerTerm: 8 })).data.id;
    const m1 = (await o.post('/api/v1/college/courses', { code: 'MA101', title: 'Calculus', credits: 4, programmeId: prog, kind: 'core', termNo: 1 })).data.id;
    const m2 = (await o.post('/api/v1/college/courses', { code: 'MA102', title: 'Linear algebra', credits: 4, programmeId: prog, kind: 'core', prerequisites: ['ma101'] })).data.id;
    await o.post('/api/v1/college/courses', { code: 'CS101', title: 'Programming', credits: 4, programmeId: prog, kind: 'elective' });
    assert.equal((await o.post('/api/v1/college/courses', { code: 'X1', title: 'Bad', credits: 3, prerequisites: ['NOPE'] })).status, 400);
    const learner = (await o.post('/api/v1/learners', { name: 'Uma', externalId: 'U1' })).data.id;
    const s1 = (await o.post('/api/v1/college/sections', { courseId: m1, termId: t1, capacity: 1 })).data.id;
    const s2 = (await o.post('/api/v1/college/sections', { courseId: m2, termId: t2, capacity: 5 })).data.id;
    const cs = (await o.get('/api/v1/college/courses')).data.courses;
    const s3 = (await o.post('/api/v1/college/sections', { courseId: cs.find((c: any) => c.code === 'CS101').id, termId: t1, capacity: 5 })).data.id;

    assert.equal((await o.post(`/api/v1/college/sections/${s1}/register`, { learnerId: learner })).status, 409, 'no programme yet');
    await o.post(`/api/v1/learners/${learner}/programme`, { programmeId: prog });
    assert.equal((await o.post(`/api/v1/college/sections/${s2}/register`, { learnerId: learner })).status, 409, 'prerequisite not passed');
    const reg1 = await o.post(`/api/v1/college/sections/${s1}/register`, { learnerId: learner });
    assert.equal(reg1.status, 201);
    const other = (await o.post('/api/v1/learners', { name: 'Omar', externalId: 'U2' })).data.id;
    await o.post(`/api/v1/learners/${other}/programme`, { programmeId: prog });
    assert.equal((await o.post(`/api/v1/college/sections/${s1}/register`, { learnerId: other })).data.error.code, 'full');
    assert.equal((await o.post(`/api/v1/college/sections/${s3}/register`, { learnerId: learner })).status, 201, '8 credits is at the limit');
    const s4 = (await o.post('/api/v1/college/sections', { courseId: m2, termId: t1, capacity: 5, code: 'B' })).data.id; void s4;

    // Grades: F first (a backlog), then a retake in Sem 2 after correcting prerequisites.
    assert.equal((await o.put(`/api/v1/college/sections/${s1}/grades`, { entries: [{ learnerId: learner, letter: 'Z' }] })).status, 400);
    assert.equal((await o.put(`/api/v1/college/sections/${s1}/grades`, { entries: [{ learnerId: learner, letter: 'F' }] })).data.saved, 1);
    await o.put(`/api/v1/college/sections/${s3}/grades`, { entries: [{ learnerId: learner, letter: 'A' }] });
    let tr = (await o.get(`/api/v1/learners/${learner}/transcript`)).data;
    assert.equal(tr.cgpa, 4, '(4*0 + 4*8)/8'); assert.deepEqual(tr.backlogs.map((b: any) => b.code), ['MA101']); assert.equal(tr.creditsEarned, 4);
    assert.equal((await o.put(`/api/v1/college/sections/${s1}/grades`, { entries: [{ learnerId: learner, letter: 'B' }] })).status, 400, 'changing a grade needs a reason');
    assert.equal((await o.put(`/api/v1/college/sections/${s1}/grades`, { entries: [{ learnerId: learner, letter: 'B', reason: 'Re-evaluation' }] })).data.saved, 1);
    tr = (await o.get(`/api/v1/learners/${learner}/transcript`)).data;
    assert.equal(tr.backlogs.length, 0); assert.equal(tr.cgpa, 7); assert.equal(tr.terms[0].gpa, 7);
    assert.equal((await o.post(`/api/v1/college/registrations/${reg1.data.id}/drop`)).status, 409, 'graded courses cannot be dropped');
    await assert.rejects(env.db.query('delete from course_results'), /append-only/);

    assert.equal((await o.post(`/api/v1/college/sections/${s2}/register`, { learnerId: learner })).status, 201, 'prerequisite now passed');
    const audit = (await o.get(`/api/v1/learners/${learner}/degree-audit`)).data;
    assert.equal(audit.creditsEarned, 8); assert.equal(audit.creditsRemaining, 2); assert.deepEqual(audit.coreRemaining.map((c: any) => c.code), ['MA102']); assert.equal(audit.eligibleToGraduate, false);
    assert.equal((await o.get(`/api/v1/audit`)).data.events.some((e: any) => e.action === 'transcript.view'), true, 'transcript views are audited');
    assert.equal((await o.put('/api/v1/college/grade-scale', { scale: [{ letter: 'S', points: 11, passing: true }] })).status, 400);
  });
});
