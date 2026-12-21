import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('mark history', () => {
  it('keeps every entry with who, when and why, for the assigned teacher and staff only, and never across schools', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'History School', name: 'Owner Person', email: 'o@h.test', password: PW, timezone: 'Asia/Kolkata' });
    const mk = async (mail: string, roles: string[]) => { await o.post('/api/v1/users', { email: mail, name: 'Person ' + mail, password: PW, roles }); const c = client(env.app); await c.post('/api/v1/auth/login', { email: mail, password: PW }); return c; };
    const teacher = await mk('t@h.test', ['teacher']), stranger = await mk('t2@h.test', ['teacher']), parent = await mk('g@h.test', ['guardian']);
    const uid = ((await o.get('/api/v1/users')).data.users as { id: string; email: string }[]).find((u) => u.email === 't@h.test')!.id;
    const cls = (await o.post('/api/v1/classes', { name: '7A' })).data.id;
    await o.post(`/api/v1/classes/${cls}/teachers`, { userId: uid });
    const a = (await o.post('/api/v1/learners', { name: 'Asha Demo', externalId: 'A' })).data.id, b = (await o.post('/api/v1/learners', { name: 'Ben Demo', externalId: 'B' })).data.id;
    for (const l of [a, b]) await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: l });
    const subj = (await o.post('/api/v1/subjects', { name: 'Maths' })).data.id;
    const scheme = (await o.post('/api/v1/grading-schemes', { name: 'S', bands: [{ min: 0, grade: 'F' }, { min: 50, grade: 'P' }] })).data.id;
    const asm = (await o.post('/api/v1/assessments', { classId: cls, subjectId: subj, schemeId: scheme, name: 'T1', maxMarks: 50, weight: 100 })).data.id;

    // draft: the teacher types, then changes her mind; submit; the office corrects with a reason
    await teacher.put(`/api/v1/assessments/${asm}/marks`, { entries: [{ learnerId: a, status: 'scored', score: 30 }, { learnerId: b, status: 'absent' }] });
    await teacher.put(`/api/v1/assessments/${asm}/marks`, { entries: [{ learnerId: a, status: 'scored', score: 35 }] });
    await teacher.post(`/api/v1/assessments/${asm}/submit`);
    assert.equal((await o.put(`/api/v1/assessments/${asm}/marks`, { entries: [{ learnerId: a, status: 'scored', score: 36, reason: 'Added the wrong total' }] })).status, 200);

    const all = (await o.get(`/api/v1/assessments/${asm}/marks/history`)).data.entries as { learnerId: string; learner: string; status: string; score: number | null; reason: string | null; afterSubmit: boolean; by: string; at: string }[];
    assert.equal(all.length, 4, 'every entry is kept, not only the latest');
    assert.deepEqual(all.filter((e) => e.learnerId === a).map((e) => e.score), [36, 35, 30], 'newest first');
    assert.equal(all[0]!.reason, 'Added the wrong total'); assert.equal(all[0]!.afterSubmit, true); assert.equal(all[0]!.learner, 'Asha Demo'); assert.match(all[0]!.by, /Owner Person/);
    assert.equal(all.find((e) => e.status === 'absent')!.learnerId, b);

    const one = (await teacher.get(`/api/v1/assessments/${asm}/marks/history?learnerId=${b}`)).data.entries as unknown[];
    assert.equal(one.length, 1, 'one learner can be asked for; the assigned teacher can read it');
    assert.equal((await stranger.get(`/api/v1/assessments/${asm}/marks/history`)).status, 404, 'a teacher of another class cannot');
    assert.equal((await parent.get(`/api/v1/assessments/${asm}/marks/history`)).status, 403, 'families never see the working history');
    assert.equal((await client(env.app).get(`/api/v1/assessments/${asm}/marks/history`)).status, 401);

    // another school
    const o2 = client(env.app);
    await o2.post('/api/v1/tenants', { institution: 'Other History School', name: 'Other Owner', email: 'o@h2.test', password: PW, timezone: 'Asia/Kolkata' });
    assert.equal((await o2.get(`/api/v1/assessments/${asm}/marks/history`)).status, 404, 'a second school cannot read it');
  });
});
