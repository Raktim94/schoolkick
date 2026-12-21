import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { enterTenant } from '../src/db.ts';
import { purgeExpiredRecycle } from '../src/modules/recycle.ts';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

type Item = { id: string; kind: string; label: string; deletedBy: string; deletedAt: string };
const bin = async (c: ReturnType<typeof client>) => (await c.get('/api/v1/recycle')).data.items as Item[];

describe('recycle bin: delete with undo, restore and purge', () => {
  it('an event removed can be put back with its answers, by the person who removed it or the owner, and leaves search and lists while gone', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Recycle School', name: 'Owner Person', email: 'o@r.test', password: PW, timezone: 'Asia/Kolkata' });
    const mk = async (mail: string, roles: string[]) => { await o.post('/api/v1/users', { email: mail, name: 'Person ' + mail, password: PW, roles }); const c = client(env.app); await c.post('/api/v1/auth/login', { email: mail, password: PW }); return c; };
    const reg = await mk('r@r.test', ['registrar']), reg2 = await mk('r2@r.test', ['registrar']), mum = await mk('g@r.test', ['guardian']);
    const kid = (await o.post('/api/v1/learners', { name: 'Asha Demo', externalId: 'A' })).data.id;
    await o.post(`/api/v1/learners/${kid}/guardians`, { email: 'g@r.test' });
    const ev = (await reg.post('/api/v1/events', { title: 'Sports day', startsOn: '2999-01-10', endsOn: '2999-01-10' })).data.id;
    assert.equal((await mum.post(`/api/v1/guardian/events/${ev}/rsvp`, { response: 'yes' })).status, 200);

    const gone = await reg.post(`/api/v1/events/${ev}/remove`);
    assert.equal(gone.status, 200); assert.ok(gone.data.recycleId, 'the response says how to undo it');
    assert.equal(((await reg.get('/api/v1/events')).data.events as unknown[]).length, 0, 'gone from the list');
    assert.equal(((await mum.get('/api/v1/guardian/events')).data.events as unknown[]).length, 0, 'and from the family’s calendar');
    assert.equal((await o.get('/api/v1/recycle')).data.items.length, 1);
    assert.match((await bin(o))[0]!.label, /Sports day/); assert.equal((await bin(o))[0]!.kind, 'event');
    assert.equal((await reg.get('/api/v1/recycle')).status, 403, 'the recycle view is the owner’s');

    assert.equal((await reg2.post(`/api/v1/recycle/${gone.data.recycleId}/restore`)).status, 403, 'a different registrar cannot restore it');
    assert.equal((await reg.post(`/api/v1/recycle/${gone.data.recycleId}/restore`)).status, 200, 'the person who removed it can undo');
    assert.equal(((await reg.get('/api/v1/events')).data.events as { id: string }[])[0]!.id, ev, 'back with the same id');
    const back = (await mum.get('/api/v1/guardian/events')).data.events as { id: string; myResponse: string }[];
    assert.equal(back[0]!.myResponse, 'yes', 'and the family’s answer came back with it');
    assert.equal((await bin(o)).length, 0, 'the bin is empty again');
    assert.equal((await reg.post(`/api/v1/recycle/${gone.data.recycleId}/restore`)).status, 404, 'restoring twice is refused');

    // the owner can restore anyone's removal
    const again = await reg.post(`/api/v1/events/${ev}/remove`);
    assert.equal((await o.post(`/api/v1/recycle/${again.data.recycleId}/restore`)).status, 200);
  });

  it('a saved report and an exam session (with seats and invigilators) come back whole', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Recycle Two', name: 'Owner Two', email: 'o@r2.test', password: PW, timezone: 'Asia/Kolkata' });
    await o.post('/api/v1/reports/saved', { name: 'Overdue 30+', kind: 'defaulters', params: { minDays: 30 } });
    const rep = (await o.get('/api/v1/reports/saved')).data.reports[0].id;
    const del = await o.post(`/api/v1/reports/saved/${rep}/delete`);
    assert.ok(del.data.recycleId); assert.equal((await o.get('/api/v1/reports/saved')).data.reports.length, 0);
    assert.equal((await o.post(`/api/v1/recycle/${del.data.recycleId}/restore`)).status, 200);
    assert.equal((await o.get('/api/v1/reports/saved')).data.reports.length, 1, 'the saved report is back');
    // saving another under the same name meanwhile blocks the restore, and says why
    const del2 = await o.post(`/api/v1/reports/saved/${rep}/delete`);
    await o.post('/api/v1/reports/saved', { name: 'Overdue 30+', kind: 'defaulters' });
    const clash = await o.post(`/api/v1/recycle/${del2.data.recycleId}/restore`);
    assert.equal(clash.status, 409); assert.match(clash.data.error.message, /same name|already|exists/i);
    assert.equal((await bin(o)).length, 1, 'a failed restore leaves it in the bin');
  });

  it('an exam session returns with its seats and invigilators, a replaced grading scale and a transfer’s class places can be undone', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Recycle Four', name: 'Owner Four', email: 'o@r4.test', password: PW, timezone: 'Asia/Kolkata' });
    const A = (await o.post('/api/v1/classes', { name: '9A' })).data.id;
    const ids: string[] = [];
    for (const n of ['Asha', 'Ben']) { const id = (await o.post('/api/v1/learners', { name: n, externalId: n })).data.id; ids.push(id); await o.post(`/api/v1/classes/${A}/enrollments`, { learnerId: id }); }
    const maths = (await o.post('/api/v1/subjects', { name: 'Maths' })).data.id, hall = (await o.post('/api/v1/timetable/rooms', { name: 'Hall' })).data.id;
    await o.put(`/api/v1/rooms/${hall}/capacity`, { capacity: 50 });
    const ses = (await o.post('/api/v1/exam-sessions', { name: 'Term exam', day: '2999-03-01', classId: A, subjectId: maths, roomId: hall, startsAt: '09:00', endsAt: '11:00' })).data.id;
    await o.post(`/api/v1/exam-sessions/${ses}/seating`);
    await o.post('/api/v1/users', { email: 't@r4.test', name: 'Tara', password: PW, roles: ['teacher'] });
    const tara = (await o.get('/api/v1/users')).data.users.find((u: any) => u.email === 't@r4.test').id;
    await o.post(`/api/v1/exam-sessions/${ses}/invigilators`, { userId: tara });

    const gone = await o.post(`/api/v1/exam-sessions/${ses}/remove`);
    assert.ok(gone.data.recycleId);
    assert.equal((await o.get('/api/v1/exam-sessions')).data.sessions.length, 0, 'the exam leaves the timetable');
    const clash = await o.post('/api/v1/exam-sessions', { name: 'Replacement', day: '2999-03-01', classId: A, subjectId: maths, roomId: hall, startsAt: '09:00', endsAt: '11:00' });
    assert.equal(clash.status, 201, 'while it is gone its slot is free');
    const blocked = await o.post(`/api/v1/recycle/${gone.data.recycleId}/restore`); assert.equal(blocked.status, 409, 'but it cannot come back on top of a clash, and says so: ' + JSON.stringify(blocked.data));
    await o.post(`/api/v1/exam-sessions/${clash.data.id}/remove`);
    assert.equal((await o.post(`/api/v1/recycle/${gone.data.recycleId}/restore`)).status, 200);
    assert.deepEqual((await o.get(`/api/v1/exam-sessions/${ses}/seating`)).data.seats.map((s: any) => s.name), ['Asha', 'Ben'], 'the seats came back');
    assert.equal((await env.db.query('select count(*)::int n from exam_invigilators where session_id = $1', [ses])).rows[0].n, 1, 'and the invigilator');

    // grading scale: replacing it keeps the old one
    await o.put('/api/v1/college/grade-scale', { scale: [{ letter: 'P', points: 10, passing: true }, { letter: 'F', points: 0, passing: false }] });
    const rep = await o.put('/api/v1/college/grade-scale', { scale: [{ letter: 'A', points: 10, passing: true }] });
    assert.ok(rep.data.recycleId, 'a replaced scale can be undone');
    assert.deepEqual((await o.get('/api/v1/college/grade-scale')).data.scale.map((g: any) => g.letter), ['A']);
    assert.equal((await o.post(`/api/v1/recycle/${rep.data.recycleId}/restore`)).status, 200);
    assert.deepEqual((await o.get('/api/v1/college/grade-scale')).data.scale.map((g: any) => g.letter).sort(), ['F', 'P'], 'the previous scale is back');

    // campus transfer drops class places; they can be put back
    const north = (await o.post('/api/v1/campuses', { name: 'North' })).data.id, south = (await o.post('/api/v1/campuses', { name: 'South' })).data.id;
    await o.post('/api/v1/campuses/tag', { kind: 'learner', id: ids[0], campusId: north }); 
    const tr = await o.post('/api/v1/campuses/transfer', { learnerId: ids[0], toCampusId: south });
    assert.equal(tr.status, 200, JSON.stringify(tr.data)); assert.equal(tr.data.removedFromClasses, 1); assert.ok(tr.data.recycleId);
    assert.equal((await env.db.query('select count(*)::int n from enrollments where learner_id = $1', [ids[0]])).rows[0].n, 0);
    assert.equal((await o.post(`/api/v1/recycle/${tr.data.recycleId}/restore`)).status, 200);
    assert.equal((await env.db.query('select count(*)::int n from enrollments where learner_id = $1', [ids[0]])).rows[0].n, 1, 'the class place is back');
  });

  it('purging needs the owner and the name typed, is recorded, and expired items are removed by the retention job', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Recycle Three', name: 'Owner Three', email: 'o@r3.test', password: PW, timezone: 'Asia/Kolkata' });
    const ev = (await o.post('/api/v1/events', { title: 'Open day', startsOn: '2999-02-01', endsOn: '2999-02-01' })).data.id;
    const gone = await o.post(`/api/v1/events/${ev}/remove`), id = gone.data.recycleId as string, label = (await bin(o))[0]!.label;
    assert.equal((await o.post(`/api/v1/recycle/${id}/purge`, { confirm: 'wrong' })).status, 400, 'the name must be typed');
    assert.equal((await o.post(`/api/v1/recycle/${id}/purge`, {})).status, 400);
    assert.equal((await o.post(`/api/v1/recycle/${id}/purge`, { confirm: label })).status, 200);
    assert.equal((await bin(o)).length, 0); assert.equal((await o.post(`/api/v1/recycle/${id}/restore`)).status, 404, 'gone for good');
    assert.equal(Number((await env.db.query(`select count(*)::int n from audit_events where action = 'recycle.purge'`)).rows[0].n) >= 1, true, 'the purge is in the audit log');

    // retention: an item past its purge date is removed by the job, a fresh one is not
    const ev2 = (await o.post('/api/v1/events', { title: 'Old thing', startsOn: '2999-03-01', endsOn: '2999-03-01' })).data.id, ev3 = (await o.post('/api/v1/events', { title: 'New thing', startsOn: '2999-03-02', endsOn: '2999-03-02' })).data.id;
    const r2 = (await o.post(`/api/v1/events/${ev2}/remove`)).data.recycleId; await o.post(`/api/v1/events/${ev3}/remove`);
    await env.db.query(`update recycle_items set purge_after = now() - interval '1 day' where id = $1`, [r2]);
    assert.equal(await purgeExpiredRecycle(env.db), 1);
    assert.deepEqual((await bin(o)).map((i) => i.label.includes('New thing')), [true]);
  });

  it('one school cannot see, restore or purge another school’s recycle bin (row-level security)', async () => {
    const a = client(env.app), b = client(env.app);
    await a.post('/api/v1/tenants', { institution: 'Bin A', name: 'Owner A1', email: 'a@bin.test', password: PW, timezone: 'Asia/Kolkata' });
    await b.post('/api/v1/tenants', { institution: 'Bin B', name: 'Owner B1', email: 'b@bin.test', password: PW, timezone: 'Asia/Kolkata' });
    const ev = (await a.post('/api/v1/events', { title: 'A only', startsOn: '2999-04-01', endsOn: '2999-04-01' })).data.id;
    const id = (await a.post(`/api/v1/events/${ev}/remove`)).data.recycleId as string;
    assert.deepEqual(await bin(b), [], 'B’s bin is empty');
    assert.equal((await b.post(`/api/v1/recycle/${id}/restore`)).status, 404);
    assert.equal((await b.post(`/api/v1/recycle/${id}/purge`, { confirm: 'A only' })).status, 404);
    const t = (await env.db.query('select id, name from tenants where name in ($1,$2) order by name', ['Bin A', 'Bin B'])).rows;
    const userB = (await env.db.query('select id from users where tenant_id = $1', [t[1].id])).rows[0].id;
    const c = await env.db.connect();
    try {
      await c.query('begin'); await enterTenant(c, t[1].id);
      assert.equal((await c.query('select count(*)::int n from recycle_items')).rows[0].n, 0, 'school B sees no rows');
      await assert.rejects(c.query(`insert into recycle_items (tenant_id, kind, label, payload, deleted_by) values ($1,'event','x','{}',$2)`, [t[0].id, userB]), /row-level security/);
      await c.query('rollback');
    } finally { c.release(); }
    assert.equal((await a.post(`/api/v1/recycle/${id}/restore`)).status, 200, 'A can still restore its own');
  });
});
