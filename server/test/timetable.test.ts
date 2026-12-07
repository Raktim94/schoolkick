import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('timetable', () => {
  it('blocks double booking, runs substitutions and holidays, scopes views, keeps history on change, and records lesson attendance', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Time School', name: 'Owner Person', email: 'o@t.test', password: PW, timezone: 'Asia/Kolkata' });
    const mk = async (mail: string, roles: string[]) => { await o.post('/api/v1/users', { email: mail, name: 'Person ' + mail, password: PW, roles }); const c = client(env.app); await c.post('/api/v1/auth/login', { email: mail, password: PW }); return c; };
    const t1 = await mk('t1@t.test', ['teacher']), t2 = await mk('t2@t.test', ['teacher']), t3 = await mk('t3@t.test', ['teacher']), par = await mk('g@t.test', ['guardian']);
    const users = (await o.get('/api/v1/users')).data.users as any[]; const id = (m: string) => users.find((u) => u.email === m).id as string;
    const year = (await o.post('/api/v1/academic/years', { name: 'Y', startsOn: '2026-01-01', endsOn: '2027-12-31' })).data.id;
    const a = (await o.post('/api/v1/classes', { name: '5A' })).data.id, b = (await o.post('/api/v1/classes', { name: '5B' })).data.id;
    for (const c of [a, b]) await o.post(`/api/v1/classes/${c}/year`, { yearId: year });
    const kid = (await o.post('/api/v1/learners', { name: 'Asha Demo', externalId: 'A' })).data.id;
    await o.post(`/api/v1/classes/${a}/enrollments`, { learnerId: kid });
    await o.post(`/api/v1/learners/${kid}/guardians`, { email: 'g@t.test' });
    const p1 = (await o.post('/api/v1/timetable/periods', { name: 'Period 1', ordinal: 1, startsAt: '09:00', endsAt: '09:45' })).data.id;
    assert.equal((await o.post('/api/v1/timetable/periods', { name: 'Bad', ordinal: 2, startsAt: '10:00', endsAt: '09:00' })).status, 400);
    const room = (await o.post('/api/v1/timetable/rooms', { name: 'Lab 1' })).data.id;
    const maths = (await o.post('/api/v1/subjects', { name: 'Maths' })).data.id;
    assert.equal((await t1.post('/api/v1/timetable/slots', {})).status, 403);

    const mon = (body: object) => o.post('/api/v1/timetable/slots', { weekday: 1, periodId: p1, subjectId: maths, ...body });
    const s1 = await mon({ classId: a, teacherId: id('t1@t.test'), roomId: room });
    assert.equal(s1.status, 201);
    assert.equal((await mon({ classId: b, teacherId: id('t1@t.test') })).status, 409, 'teacher double booking');
    assert.equal((await mon({ classId: b, teacherId: id('t2@t.test'), roomId: room })).status, 409, 'room double booking');
    assert.equal((await mon({ classId: a, teacherId: id('t2@t.test') })).status, 409, 'class double booking');
    assert.equal((await mon({ classId: b, teacherId: id('t2@t.test') })).status, 201);

    // The next Monday after today in the school's time zone (new slots only start counting from today), so this never goes stale.
    const todayIst = new Date(Date.now() + 5.5 * 3_600_000);
    const shift = (n: number) => { const d = new Date(Date.UTC(todayIst.getUTCFullYear(), todayIst.getUTCMonth(), todayIst.getUTCDate() + ((8 - todayIst.getUTCDay()) % 7 || 7) + n)); return d.toISOString().slice(0, 10); };
    const day = shift(0), week = shift(2), tue = shift(1), mon2 = shift(7), mon3 = shift(14);
    const wk = (c: ReturnType<typeof client>, path: string) => c.get(`/api/v1/timetable/${path}?week=${week}`);
    assert.equal((await wk(t1, 'mine')).data.days[0].lessons.length, 1);
    assert.equal((await wk(t3, 'mine')).data.days[0].lessons.length, 0);
    assert.equal((await wk(par, `child/${kid}`)).data.days[0].lessons[0].class, '5A');
    assert.equal((await wk(par, `child/${(await o.post('/api/v1/learners', { name: 'Other Kid' })).data.id}`)).status, 404, 'a family cannot read another child’s timetable');

    // substitution: t2 already teaches Period 1 on Monday, t3 is free; both teachers are told, nobody sees details
    assert.equal((await o.post(`/api/v1/timetable/slots/${s1.data.id}/substitute`, { day, substituteId: id('t2@t.test'), reason: 'Sick leave' })).status, 409);
    assert.equal((await o.post(`/api/v1/timetable/slots/${s1.data.id}/substitute`, { day: tue, substituteId: id('t3@t.test'), reason: 'Sick leave' })).status, 400, 'not a Monday');
    const sub = await o.post(`/api/v1/timetable/slots/${s1.data.id}/substitute`, { day, substituteId: id('t3@t.test'), reason: 'Sick leave' });
    assert.equal(sub.status, 201);
    assert.equal((await o.post(`/api/v1/timetable/slots/${s1.data.id}/substitute`, { day, substituteId: id('t3@t.test'), reason: 'again' })).status, 409);
    assert.equal((await env.db.query(`select count(*)::int as n from notifications where template = 'substitution'`)).rows[0].n, 2);
    const t3week = (await wk(t3, 'mine')).data.days[0].lessons;
    assert.equal(t3week.length, 1); assert.equal(t3week[0].status, 'substituted');
    assert.equal((await wk(par, `child/${kid}`)).data.days[0].lessons[0].substitute, 'Person t3@t.test');

    // lesson attendance: only the substitute (not the original teacher) takes it that day; whole-day attendance is untouched
    const marks = [{ learnerId: kid, status: 'present' }];
    assert.equal((await t1.put(`/api/v1/timetable/slots/${s1.data.id}/attendance`, { day, marks })).status, 403);
    assert.equal((await t3.put(`/api/v1/timetable/slots/${s1.data.id}/attendance`, { day, marks })).data.saved, 1);
    assert.equal((await t3.put(`/api/v1/timetable/slots/${s1.data.id}/attendance`, { day, marks })).data.saved, 0);
    assert.equal(Number((await env.db.query('select count(*) from attendance_events')).rows[0].count), 0);

    // holidays override lessons; cancelling shows as cancelled
    await o.post(`/api/v1/academic/years/${year}/holidays`, { day: mon2, name: 'School closed' });
    const w2 = (await o.get(`/api/v1/timetable/class/${a}?week=${mon2}`)).data.days[0].lessons[0];
    assert.equal(w2.status, 'holiday'); assert.equal(w2.holiday, 'School closed');
    assert.equal((await o.post(`/api/v1/timetable/slots/${s1.data.id}/substitute`, { day: mon2, reason: 'x1x' })).status, 400);
    assert.equal((await o.post(`/api/v1/timetable/slots/${s1.data.id}/substitute`, { day: mon3, reason: 'Trip' })).status, 201);
    assert.equal((await o.get(`/api/v1/timetable/class/${a}?week=${mon3}`)).data.days[0].lessons[0].status, 'cancelled');

    // changing a lesson keeps the old slot as history and the conflict rules still apply to the new one
    assert.equal((await o.post(`/api/v1/timetable/slots/${s1.data.id}/replace`, { teacherId: id('t2@t.test') })).status, 409, 't2 is busy in that period');
    assert.equal((await env.db.query('select ended_on from timetable_slots where id = $1', [s1.data.id])).rows[0].ended_on, null, 'a refused change leaves the old slot in place');
    const rep = await o.post(`/api/v1/timetable/slots/${s1.data.id}/replace`, { teacherId: id('t3@t.test') });
    assert.equal(rep.status, 201);
    assert.equal((await env.db.query('select count(*)::int as n from timetable_slots where class_id = $1', [a])).rows[0].n, 2);
  });
});
