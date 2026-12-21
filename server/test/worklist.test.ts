import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });
type Item = { id: string; kind: string; urgency: number; to: string; name?: string; count?: number; learnerId?: string; amountMinor?: number };

describe('role worklists', () => {
  it('teacher: what needs me today, most urgent first, only my own classes, with an honest empty list', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Worklist School', name: 'Owner Person', email: 'o@w.test', password: PW, timezone: 'Asia/Kolkata' });
    const mk = async (mail: string, roles: string[]) => { await o.post('/api/v1/users', { email: mail, name: 'Person ' + mail, password: PW, roles }); const c = client(env.app); await c.post('/api/v1/auth/login', { email: mail, password: PW }); return c; };
    const teacher = await mk('t@w.test', ['teacher']), other = await mk('t2@w.test', ['teacher']);
    const uid = ((await o.get('/api/v1/users')).data.users as { id: string; email: string }[]).find((u) => u.email === 't@w.test')!.id;
    assert.deepEqual((await teacher.get('/api/v1/dashboard/worklist')).data.items, [], 'nothing to do yet: an empty list, not a made-up task');

    const mine = (await o.post('/api/v1/classes', { name: '5A' })).data.id, theirs = (await o.post('/api/v1/classes', { name: '9Z' })).data.id;
    await o.post(`/api/v1/classes/${mine}/teachers`, { userId: uid });
    for (const [c, n] of [[mine, 'Asha Demo'], [theirs, 'Zed Demo']] as const) { const id = (await o.post('/api/v1/learners', { name: n })).data.id; await o.post(`/api/v1/classes/${c}/enrollments`, { learnerId: id }); }
    const subj = (await o.post('/api/v1/subjects', { name: 'Maths' })).data.id;
    const scheme = (await o.post('/api/v1/grading-schemes', { name: 'S', bands: [{ min: 0, grade: 'F' }, { min: 50, grade: 'P' }] })).data.id;
    const asm = (await o.post('/api/v1/assessments', { classId: mine, subjectId: subj, schemeId: scheme, name: 'T1', maxMarks: 10, weight: 100 })).data.id;
    await o.post('/api/v1/assessments', { classId: theirs, subjectId: subj, schemeId: scheme, name: 'Other T1', maxMarks: 10, weight: 100 });

    const items = (await teacher.get('/api/v1/dashboard/worklist')).data.items as Item[];
    assert.deepEqual(items.map((i) => i.kind), ['attendance', 'marks'], 'attendance not taken comes before marks to enter');
    assert.equal(items[0]!.name, '5A'); assert.equal(items[0]!.to, `/classes/${mine}`);
    assert.equal(items[1]!.to, `/marks/${asm}`); assert.equal(items[1]!.count, 1, 'one learner still has no mark');
    assert.ok(items[0]!.urgency < items[1]!.urgency);
    assert.deepEqual((await other.get('/api/v1/dashboard/worklist')).data.items, [], 'another teacher sees none of it');

    await teacher.put(`/api/v1/classes/${mine}/attendance`, { marks: [{ learnerId: ((await teacher.get(`/api/v1/classes/${mine}/attendance`)).data.roster[0].learnerId), status: 'present' }] });
    assert.deepEqual(((await teacher.get('/api/v1/dashboard/worklist')).data.items as Item[]).map((i) => i.kind), ['marks'], 'once attendance is taken the row goes away');
    assert.equal((await o.get('/api/v1/dashboard/worklist')).status, 403, 'the owner has their own overview');
  });

  it('finance: unsettled payments, refunds and overdue fees', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Finance Worklist', name: 'Owner Person', email: 'o@fw.test', password: PW, timezone: 'Asia/Kolkata' });
    await o.post('/api/v1/users', { email: 'f@fw.test', name: 'Fin Person', password: PW, roles: ['finance'] });
    const fin = client(env.app); await fin.post('/api/v1/auth/login', { email: 'f@fw.test', password: PW });
    assert.deepEqual((await fin.get('/api/v1/dashboard/worklist')).data.items, []);
    const kid = (await o.post('/api/v1/learners', { name: 'Asha Demo', externalId: 'A' })).data.id;
    await o.post('/api/v1/fees/invoices', { learnerId: kid, description: 'Old', kind: 'tuition', amountMinor: 2500, dueDate: '2020-01-01' });
    const items = (await fin.get('/api/v1/dashboard/worklist')).data.items as Item[];
    assert.deepEqual(items.map((i) => i.kind), ['overdue']);
    assert.equal(items[0]!.count, 1); assert.equal(items[0]!.amountMinor, 2500); assert.equal(items[0]!.to, '/fees');
  });

  it('guardian: due fees, a new report card and notices, per linked child only', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Family Worklist', name: 'Owner Person', email: 'o@gw.test', password: PW, timezone: 'Asia/Kolkata' });
    const mk = async (mail: string) => { await o.post('/api/v1/users', { email: mail, name: 'Person ' + mail, password: PW, roles: ['guardian'] }); const c = client(env.app); await c.post('/api/v1/auth/login', { email: mail, password: PW }); return c; };
    const par = await mk('g@gw.test'), stranger = await mk('s@gw.test');
    const a = (await o.post('/api/v1/learners', { name: 'Asha Demo', externalId: 'A' })).data.id, b = (await o.post('/api/v1/learners', { name: 'Ben Demo', externalId: 'B' })).data.id;
    await o.post(`/api/v1/learners/${a}/guardians`, { email: 'g@gw.test' }); await o.post(`/api/v1/learners/${b}/guardians`, { email: 'g@gw.test' });
    assert.deepEqual((await par.get('/api/v1/dashboard/worklist')).data.items, []);
    await o.post('/api/v1/fees/invoices', { learnerId: a, description: 'Fee', kind: 'tuition', amountMinor: 5000, dueDate: '2999-01-01' });
    await o.post('/api/v1/fees/invoices', { learnerId: b, description: 'Old', kind: 'tuition', amountMinor: 7000, dueDate: '2020-01-01' });
    const items = (await par.get('/api/v1/dashboard/worklist')).data.items as Item[];
    assert.deepEqual(items.map((i) => [i.kind, i.name]), [['fees-due', 'Ben Demo'], ['fees-due', 'Asha Demo']], 'the overdue child comes first');
    assert.equal(items[0]!.amountMinor, 7000); assert.equal(items[0]!.learnerId, b);
    assert.deepEqual((await stranger.get('/api/v1/dashboard/worklist')).data.items, [], 'a family not linked to the children sees nothing');
  });
});
