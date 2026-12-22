import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
let o: ReturnType<typeof client>, reg: ReturnType<typeof client>, teacher: ReturnType<typeof client>;
const ids: Record<string, string> = {};

const login = async (mail: string, pw = PW) => { const c = client(env.app); const r = await c.post('/api/v1/auth/login', { email: mail, password: pw }); return { c, status: r.status }; };
const api = (c: ReturnType<typeof client>) => ({
  ok: async (path: string, body?: unknown) => { const r = await c.post('/api/v1' + path, body); assert.ok(r.status < 300, `${path} -> ${r.status} ${JSON.stringify(r.data)}`); return r.data; },
  no: async (path: string, status: number, body?: unknown) => { const r = await c.post('/api/v1' + path, body); assert.equal(r.status, status, `${path} -> ${r.status} ${JSON.stringify(r.data)}`); return r.data; },
  get: async (path: string) => { const r = await c.get('/api/v1' + path); assert.equal(r.status, 200, `${path} -> ${r.status}`); return r.data; },
});

before(async () => {
  env = await freshApp();
  o = client(env.app);
  await api(o).ok('/tenants', { institution: 'Fix School', name: 'Owner Person', email: 'o@fix.test', password: PW, timezone: 'Asia/Kolkata' });
  for (const [k, role] of [['reg', 'registrar'], ['teach', 'teacher'], ['mum', 'guardian']]) ids[k!] = (await api(o).ok('/users', { email: `${k}@fix.test`, name: `${k} person`, password: PW, roles: [role] })).id;
  reg = (await login('reg@fix.test')).c; teacher = (await login('teach@fix.test')).c;
  ids.cls = (await api(o).ok('/classes', { name: 'Class 1A' })).id;
  await api(o).ok(`/classes/${ids.cls}/teachers`, { userId: ids.teach });
  ids.kid = (await api(o).ok('/learners', { name: 'Asha Rao', externalId: 'S1' })).id;
  ids.kid2 = (await api(o).ok('/learners', { name: 'Ben Roy', externalId: 'S2' })).id;
  for (const k of [ids.kid, ids.kid2]) await api(o).ok(`/classes/${ids.cls}/enrollments`, { learnerId: k });
});
after(async () => { await env.close(); });

describe('accounts can be corrected and switched off', () => {
  it('switching an account off ends its sessions and blocks sign-in; switching it on restores it', async () => {
    const t = (await login('teach@fix.test')).c;
    await api(reg).no(`/users/${ids.teach}/active`, 403, { active: false });
    await api(o).ok(`/users/${ids.teach}/active`, { active: false });
    assert.equal((await t.get('/api/v1/classes')).status, 401);
    assert.equal((await login('teach@fix.test')).status, 401);
    await api(o).ok(`/users/${ids.teach}/active`, { active: true });
    const again = await login('teach@fix.test'); assert.equal(again.status, 200); teacher = again.c;
  });
  it('the owner cannot lock the school out', async () => {
    const me = (await api(o).get('/users')).users.find((u: { email: string }) => u.email === 'o@fix.test').id;
    await api(o).no(`/users/${me}/active`, 409, { active: false });
    await api(o).no(`/users/${me}/update`, 409, { name: 'Owner Person', email: 'o@fix.test', roles: ['teacher'] });
    await api(o).no(`/users/${me}/password`, 409, { password: PW + '!' });
  });
  it('a temporary password and a corrected email work; a duplicate email is refused', async () => {
    await api(o).no(`/users/${ids.mum}/update`, 409, { name: 'Mum', email: 'reg@fix.test', roles: ['guardian'] });
    await api(o).ok(`/users/${ids.mum}/update`, { name: 'Meera Rao', email: 'meera@fix.test', roles: ['guardian'] });
    await api(o).ok(`/users/${ids.mum}/password`, { password: 'temporary password 9' });
    assert.equal((await login('meera@fix.test', 'temporary password 9')).status, 200);
    assert.equal((await login('meera@fix.test')).status, 401);
  });
  it('another school cannot touch these accounts or records', async () => {
    const other = client(env.app);
    await api(other).ok('/tenants', { institution: 'Other', name: 'Else Where', email: 'x@other.test', password: PW, timezone: 'UTC' });
    for (const path of [`/users/${ids.teach}/update`, `/users/${ids.teach}/active`, `/learners/${ids.kid}/leave`, `/learners/${ids.kid}/update`, `/classes/${ids.cls}/rename`, `/classes/${ids.cls}/delete`])
      await api(other).no(path, 404, { name: 'Zed Zed', email: 'z@z.test', reason: 'not mine', active: false });
  });
});

describe('learners', () => {
  it('name and student ID can be corrected, but not to a taken ID', async () => {
    await api(reg).no(`/learners/${ids.kid}/update`, 409, { name: 'Asha Rao', externalId: 'S2' });
    await api(reg).ok(`/learners/${ids.kid}/update`, { name: 'Asha R. Rao', externalId: 'S1' });
    await api(teacher).no(`/learners/${ids.kid}/update`, 403, { name: 'x y' });
  });
  it('a leaver goes off the register and the list, keeps unpaid fees, and can be re-admitted', async () => {
    await api(o).ok('/fees/invoices', { learnerId: ids.kid2, description: 'Term 1', kind: 'tuition', amountMinor: 5000, dueDate: '2027-01-01' });
    await api(reg).no(`/learners/${ids.kid2}/leave`, 400, { reason: '' });
    const left = await api(reg).ok(`/learners/${ids.kid2}/leave`, { reason: 'Family moved away' });
    assert.deepEqual(left.classes, ['Class 1A']); assert.equal(left.due[0].dueMinor, 5000);
    await api(reg).no(`/learners/${ids.kid2}/leave`, 409, { reason: 'again' });
    assert.equal((await api(teacher).get(`/classes/${ids.cls}/attendance`)).roster.length, 1);
    assert.equal((await api(o).get('/learners')).learners.length, 1);
    assert.equal((await api(o).get('/classes')).classes[0].learners, 1);
    assert.equal((await api(reg).get('/learners/left')).learners[0].reason, 'Family moved away');
    assert.equal((await api(o).get('/fees/invoices')).invoices.length, 1);
    assert.equal((await api(o).get('/fees/slips')).slips.length, 1, 'what a leaver owes can still be printed');
    for (const path of ['india', '360', 'progress-cards']) assert.notEqual((await o.get(`/api/v1/learners/${ids.kid2}/${path}`)).status, 404, `${path} of a leaver still opens`);
    await api(reg).ok(`/learners/${ids.kid2}/return`, { classId: ids.cls });
    assert.equal((await api(teacher).get(`/classes/${ids.cls}/attendance`)).roster.length, 2);
  });
});

describe('classes', () => {
  it('rename, take a learner out with undo, remove a teacher, delete only when empty and unused', async () => {
    await api(reg).ok(`/classes/${ids.cls}/rename`, { name: 'Class 1B' });
    const out = await api(reg).ok(`/classes/${ids.cls}/enrollments/remove`, { learnerId: ids.kid });
    assert.equal((await api(reg).get(`/classes/${ids.cls}/members`)).learners.length, 1);
    await api(reg).ok(`/recycle/${out.recycleId}/restore`);
    assert.equal((await api(reg).get(`/classes/${ids.cls}/members`)).learners.length, 2);
    await api(reg).no(`/classes/${ids.cls}/delete`, 409);
    const empty = (await api(o).ok('/classes', { name: 'Mistake' })).id;
    await api(o).ok(`/classes/${empty}/teachers`, { userId: ids.teach });
    await api(reg).ok(`/classes/${empty}/teachers/remove`, { userId: ids.teach });
    await api(o).ok(`/classes/${empty}/teachers`, { userId: ids.teach });
    await api(reg).ok(`/classes/${empty}/delete`);
  });
});

describe('year end', () => {
  it('a class made while a year is in session belongs to it; next year can copy the classes; archived classes drop off', async () => {
    const s = client(env.app), a = api(s);
    await a.ok('/tenants', { institution: 'Year School', name: 'Year Owner', email: 'y@fix.test', password: PW, timezone: 'UTC' });
    const before = (await a.ok('/classes', { name: 'Class 1' })).id;
    const campus = (await a.ok('/campuses', { name: 'North' })).id;
    await a.ok('/campuses/tag', { kind: 'class', id: before, campusId: campus });
    const y1 = (await a.ok('/academic/years', { name: 'Y1', startsOn: '2030-04-01', endsOn: '2031-03-31' })).id;
    await a.ok(`/academic/years/${y1}/status`, { status: 'active' });
    await a.ok('/classes', { name: 'Class 2' });
    let classes = (await a.get('/classes')).classes;
    assert.deepEqual(classes.map((c: { year: string }) => c.year), ['Y1', 'Y1'], 'earlier and later classes are both in the year');
    const y2 = (await a.ok('/academic/years', { name: 'Y2', startsOn: '2031-04-01', endsOn: '2032-03-31' })).id;
    assert.equal((await a.ok(`/academic/years/${y2}/classes`, { copyFrom: y1 })).added, 2);
    assert.equal((await a.ok(`/academic/years/${y2}/classes`, { copyFrom: y1 })).added, 0, 'copying twice adds nothing');
    const copied = await env.db.query(`select count(*)::int n from classes where year_id = $1 and campus_id = $2`, [y2, campus]);
    assert.equal(copied.rows[0].n, 1, 'a copied class keeps its campus');
    await a.ok(`/academic/years/${y1}/status`, { status: 'archived' });
    classes = (await a.get('/classes')).classes;
    assert.equal(classes.length, 2); assert.ok(classes.every((c: { id: string; year: string }) => c.year === 'Y2' && c.id !== before));
    assert.equal((await a.get('/classes?past=1')).classes.length, 4);
  });
});

describe('homework, notices, events, years, assessments', () => {
  it('homework can be corrected, deleted and put back', async () => {
    const id = (await api(teacher).ok('/homework', { classId: ids.cls, title: 'Raed ch 1', dueOn: '2999-01-01' })).id;
    await api(teacher).ok(`/homework/${id}/update`, { title: 'Read ch 1', dueOn: '2999-01-02' });
    const gone = await api(teacher).ok(`/homework/${id}/delete`);
    assert.equal((await api(teacher).get('/homework')).homework.length, 0);
    await api(teacher).ok(`/recycle/${gone.recycleId}/restore`);
    assert.equal((await api(teacher).get('/homework')).homework[0].title, 'Read ch 1');
  });
  it('a draft notice can be corrected and deleted; a published one cannot', async () => {
    const id = (await api(o).ok('/announcements', { title: 'Sprots', body: 'Friday', audience: { kind: 'all' } })).id;
    await api(o).ok(`/announcements/${id}/update`, { title: 'Sports', body: 'Friday 9 am' });
    await api(teacher).no(`/announcements/${id}/delete`, 404);
    const gone = await api(o).ok(`/announcements/${id}/delete`);
    await api(o).ok(`/recycle/${gone.recycleId}/restore`);
    await api(o).ok(`/announcements/${id}/publish`);
    await api(o).no(`/announcements/${id}/update`, 409, { title: 'x', body: 'y' });
    await api(o).no(`/announcements/${id}/delete`, 409);
  });
  it('an event can be corrected', async () => {
    const id = (await api(o).ok('/events', { title: 'Anual day', startsOn: '2999-02-01' })).id;
    await api(o).ok(`/events/${id}/update`, { title: 'Annual day', startsOn: '2999-02-02' });
    assert.equal((await api(o).get('/events')).events[0].startsOn, '2999-02-02');
  });
  it('a mistyped term or holiday can be removed', async () => {
    const y = (await api(o).ok('/academic/years', { name: '2998-99', startsOn: '2998-04-01', endsOn: '2999-03-31' })).id;
    const term = (await api(reg).ok(`/academic/years/${y}/terms`, { name: 'T1', startsOn: '2998-04-01', endsOn: '2998-09-01' })).id;
    const hol = (await api(reg).ok(`/academic/years/${y}/holidays`, { name: 'Oops', day: '2998-05-01' })).id;
    await api(reg).ok(`/academic/terms/${term}/delete`);
    await api(reg).ok(`/academic/holidays/${hol}/delete`);
    const years = (await api(o).get('/academic/years')).years;
    assert.equal(years[0].terms.length + years[0].holidays.length, 0);
  });
  it('an empty assessment can be renamed and deleted; one with marks is kept', async () => {
    const scheme = (await api(o).ok('/grading-schemes', { name: 'Std', bands: [{ min: 0, grade: 'F' }, { min: 40, grade: 'P' }] })).id;
    const subject = (await api(o).ok('/subjects', { name: 'Maths' })).id;
    const make = async () => (await api(teacher).ok('/assessments', { classId: ids.cls, subjectId: subject, schemeId: scheme, name: 'Tset', maxMarks: 10, weight: 100 })).id;
    const a = await make();
    await api(teacher).ok(`/assessments/${a}/rename`, { name: 'Test' });
    await api(teacher).ok(`/assessments/${a}/delete`);
    const b = await make();
    assert.equal((await teacher.put(`/api/v1/assessments/${b}/marks`, { entries: [{ learnerId: ids.kid, status: 'scored', score: 5 }] })).status, 200);
    await api(teacher).no(`/assessments/${b}/delete`, 409);
  });
  it('an application typo can be corrected before enrolment', async () => {
    const program = (await api(o).ok('/admissions/programs', { name: 'Class 1', capacity: 5 })).id;
    const app = (await api(reg).ok('/admissions/applications', { programId: program, childName: 'Nele Das', guardianName: 'Nita Das', guardianEmail: 'nita@fix.test' })).id;
    await api(reg).ok(`/admissions/applications/${app}/update`, { childName: 'Neel Das', guardianName: 'Nita Das', guardianEmail: 'nita@fix.test' });
    assert.equal((await api(reg).get('/admissions/applications')).applications[0].child, 'Neel Das');
  });
});
