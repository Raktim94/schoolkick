import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

type Pb = { id: string; steps: { id: string; done: boolean | null; open: number }[] };
const step = (pbs: Pb[], pb: string, id: string) => pbs.find((p) => p.id === pb)!.steps.find((s) => s.id === id)!;

describe('playbooks', () => {
  it('reports live status from the data, and only to roles that run the procedures', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Playbook School', name: 'Owner Person', email: 'o@p.test', password: PW, timezone: 'Asia/Kolkata' });
    const mk = async (mail: string, roles: string[]) => { await o.post('/api/v1/users', { email: mail, name: 'Person ' + mail, password: PW, roles }); const c = client(env.app); await c.post('/api/v1/auth/login', { email: mail, password: PW }); return c; };
    const fin = await mk('f@p.test', ['finance']), teacher = await mk('t@p.test', ['teacher']), par = await mk('g@p.test', ['guardian']);

    const empty = (await o.get('/api/v1/playbooks')).data.playbooks as Pb[];
    assert.equal(empty.length, 6, 'the owner sees every procedure');
    assert.equal(step(empty, 'year-start', 'year').done, false, 'a fresh school has no active year');
    assert.equal(step(empty, 'year-start', 'classes').done, false);
    assert.equal(step(empty, 'daily', 'corrections').done, null, 'routine checks are not claimed as done');

    const cls = (await o.post('/api/v1/classes', { name: '5A' })).data.id;
    const kid = (await o.post('/api/v1/learners', { name: 'Asha Demo', externalId: 'A' })).data.id;
    await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: kid });
    await o.post('/api/v1/fees/invoices', { learnerId: kid, description: 'Old', kind: 'tuition', amountMinor: 2500, dueDate: '2020-01-01' });

    const now = (await o.get('/api/v1/playbooks')).data.playbooks as Pb[];
    assert.equal(step(now, 'year-start', 'classes').done, true, 'creating a class completes the step');
    assert.equal(step(now, 'daily', 'attendance').done, false);
    assert.equal(step(now, 'daily', 'attendance').open, 1, 'one class has no attendance today');
    assert.equal(step(now, 'fee-cycle', 'overdue').open, 1, 'the overdue invoice is counted');
    assert.equal(step(now, 'fee-cycle', 'overdue').done, false, 'and the step stays open until nothing is overdue');

    assert.equal(step(now, 'fee-cycle', 'refunds').done, false, 'an empty queue is not progress before any fee was issued');
    const f = (await fin.get('/api/v1/playbooks')).data.playbooks as Pb[];
    assert.deepEqual(f.map((p) => p.id), ['fee-cycle'], 'finance sees only the fee cycle');
    assert.deepEqual(((await teacher.get('/api/v1/playbooks')).data.playbooks as Pb[]).map((p) => p.id), ['teacher-day', 'teacher-marks'], 'a teacher sees their own procedures only');
    assert.deepEqual(((await par.get('/api/v1/playbooks')).data.playbooks as Pb[]).map((p) => p.id), ['family'], 'a parent sees the family procedure only');
    assert.equal((await client(env.app).get('/api/v1/playbooks')).status, 401);
  });

  it('teacher and family procedures read live status from that person’s own data', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Own Data School', name: 'Owner Person', email: 'o@od.test', password: PW, timezone: 'Asia/Kolkata' });
    const mk = async (mail: string, roles: string[]) => { await o.post('/api/v1/users', { email: mail, name: 'Person ' + mail, password: PW, roles }); const c = client(env.app); await c.post('/api/v1/auth/login', { email: mail, password: PW }); return c; };
    const teacher = await mk('t@od.test', ['teacher']), other = await mk('t2@od.test', ['teacher']), par = await mk('g@od.test', ['guardian']), par2 = await mk('g2@od.test', ['guardian']);
    const users = (await o.get('/api/v1/users')).data.users as { id: string; email: string }[];
    const uid = (m: string) => users.find((u) => u.email === m)!.id;
    const cls = (await o.post('/api/v1/classes', { name: '6A' })).data.id;
    await o.post(`/api/v1/classes/${cls}/teachers`, { userId: uid('t@od.test') });
    const kid = (await o.post('/api/v1/learners', { name: 'Asha Demo', externalId: 'A' })).data.id;
    await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: kid });
    await o.post(`/api/v1/learners/${kid}/guardians`, { email: 'g@od.test' });

    const t0 = (await teacher.get('/api/v1/playbooks')).data.playbooks as Pb[];
    assert.equal(step(t0, 'teacher-day', 'attendance').done, false); assert.equal(step(t0, 'teacher-day', 'attendance').open, 1, 'their class has no attendance yet');
    assert.equal(step(t0, 'teacher-marks', 'create').done, false, 'no assessment yet');
    const o0 = (await other.get('/api/v1/playbooks')).data.playbooks as Pb[];
    assert.equal(step(o0, 'teacher-day', 'attendance').done, false, 'a teacher with no class has nothing to mark, so it is not claimed as done');
    assert.equal(step(o0, 'teacher-day', 'attendance').open, 0);

    await teacher.put(`/api/v1/classes/${cls}/attendance`, { marks: [{ learnerId: kid, status: 'present' }] });
    assert.equal(step((await teacher.get('/api/v1/playbooks')).data.playbooks, 'teacher-day', 'attendance').done, true);
    assert.equal(step((await other.get('/api/v1/playbooks')).data.playbooks, 'teacher-day', 'attendance').done, false, 'another teacher is not credited');

    const subj = (await o.post('/api/v1/subjects', { name: 'Maths' })).data.id;
    const scheme = (await o.post('/api/v1/grading-schemes', { name: 'S', bands: [{ min: 0, grade: 'F' }, { min: 50, grade: 'P' }] })).data.id;
    await o.post('/api/v1/assessments', { classId: cls, subjectId: subj, schemeId: scheme, name: 'T1', maxMarks: 10, weight: 100 });
    const t1 = (await teacher.get('/api/v1/playbooks')).data.playbooks as Pb[];
    assert.equal(step(t1, 'teacher-marks', 'create').done, true); assert.equal(step(t1, 'teacher-marks', 'enter').done, false); assert.equal(step(t1, 'teacher-marks', 'enter').open, 1);

    const f0 = (await par.get('/api/v1/playbooks')).data.playbooks as Pb[];
    assert.equal(step(f0, 'family', 'fees').done, false, 'no invoices yet is not claimed as paid up');
    const inv = (await o.post('/api/v1/fees/invoices', { learnerId: kid, description: 'Fee', kind: 'tuition', amountMinor: 5000, dueDate: '2999-01-01' })).data.id;
    assert.equal(step((await par.get('/api/v1/playbooks')).data.playbooks, 'family', 'fees').open, 1);
    assert.equal(step((await par2.get('/api/v1/playbooks')).data.playbooks, 'family', 'fees').open, 0, 'a family with no link to the child sees nothing of it');
    await o.post(`/api/v1/fees/invoices/${inv}/payments/manual`, { amountMinor: 5000, method: 'cash', reference: 'R1' });
    const f1 = (await par.get('/api/v1/playbooks')).data.playbooks as Pb[];
    assert.equal(step(f1, 'family', 'fees').done, true); assert.equal(step(f1, 'family', 'fees').open, 0);
  });
});
