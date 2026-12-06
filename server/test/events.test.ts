import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('events and parent-teacher messages', () => {
  it('shows events only to the right families with RSVP, and keeps messages between a parent and their own child’s teacher', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Talk School', name: 'Owner', email: 'o@e.test', password: PW, timezone: 'Asia/Kolkata' });
    const a = (await o.post('/api/v1/classes', { name: '7A' })).data.id, b = (await o.post('/api/v1/classes', { name: '7B' })).data.id;
    const ka = (await o.post('/api/v1/learners', { name: 'Asha', externalId: '1' })).data.id, kb = (await o.post('/api/v1/learners', { name: 'Ben', externalId: '2' })).data.id;
    await o.post(`/api/v1/classes/${a}/enrollments`, { learnerId: ka }); await o.post(`/api/v1/classes/${b}/enrollments`, { learnerId: kb });
    for (const [mail, role] of [['t@e.test', 'teacher'], ['t2@e.test', 'teacher'], ['ga@e.test', 'guardian'], ['gb@e.test', 'guardian']]) await o.post('/api/v1/users', { email: mail, name: 'User ' + mail.split('@')[0], password: PW, roles: [role] });
    const users = (await o.get('/api/v1/users')).data.users, id = (m: string) => users.find((u: any) => u.email === m).id;
    await o.post(`/api/v1/classes/${a}/teachers`, { userId: id('t@e.test') }); await o.post(`/api/v1/classes/${b}/teachers`, { userId: id('t2@e.test') });
    await o.post(`/api/v1/learners/${ka}/guardians`, { email: 'ga@e.test' }); await o.post(`/api/v1/learners/${kb}/guardians`, { email: 'gb@e.test' });
    const t = client(env.app), ga = client(env.app), gb = client(env.app);
    await t.post('/api/v1/auth/login', { email: 't@e.test', password: PW }); await ga.post('/api/v1/auth/login', { email: 'ga@e.test', password: PW }); await gb.post('/api/v1/auth/login', { email: 'gb@e.test', password: PW });

    // Events: a teacher can add one only for their own class; families see only theirs.
    const day = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    assert.equal((await t.post('/api/v1/events', { title: 'Everyone', startsOn: day })).status, 403);
    assert.equal((await t.post('/api/v1/events', { title: 'Other class', startsOn: day, audience: { kind: 'class', classIds: [b] } })).status, 403);
    const ev = await t.post('/api/v1/events', { title: 'Class 7A picnic', startsOn: day, location: 'Park', audience: { kind: 'class', classIds: [a] } });
    assert.equal(ev.status, 201);
    const sent = async (tpl: string) => (await env.db.query(`select u.email from notifications n join users u on u.id = n.recipient_user_id where n.template = $1 order by u.email`, [tpl])).rows.map((r: any) => r.email);
    assert.deepEqual(await sent('new_event'), ['ga@e.test'], 'only the class families are told, with no event details in the notice');
    assert.equal((await t.get(`/api/v1/events/${ev.data.id}/delivery`)).data.recipients.length, 1, 'delivery view lists who was told');
    assert.equal((await t.post('/api/v1/events', { title: 'Staff-only audience', startsOn: day, audience: { kind: 'list', learnerIds: [ka] } })).status, 403, 'teachers cannot use wider audiences');
    const lst = await o.post('/api/v1/events', { title: 'Selected families', startsOn: day, audience: { kind: 'list', learnerIds: [kb] } });
    assert.equal(lst.status, 201);
    assert.equal((await gb.get('/api/v1/guardian/events')).data.events.length, 1, 'a custom list reaches only its families');
    assert.equal((await o.post('/api/v1/events', { title: 'Nobody', startsOn: day, audience: { kind: 'list', learnerIds: [] } })).status, 400);
    assert.equal((await ga.get('/api/v1/guardian/events')).data.events.length, 1);
    assert.equal((await gb.get('/api/v1/guardian/events')).data.events.length, 1);
    assert.equal((await gb.post(`/api/v1/guardian/events/${ev.data.id}/rsvp`, { response: 'yes' })).status, 404);
    assert.equal((await ga.post(`/api/v1/guardian/events/${ev.data.id}/rsvp`, { response: 'maybe' })).status, 200);
    assert.equal((await ga.post(`/api/v1/guardian/events/${ev.data.id}/rsvp`, { response: 'yes' })).status, 200);
    assert.equal((await ga.post(`/api/v1/guardian/events/${ev.data.id}/rsvp`, { response: 'sure' })).status, 400);
    const row = (await t.get('/api/v1/events')).data.events[0];
    assert.deepEqual([row.yes, row.no, row.maybe], [1, 0, 0]);

    // Messages: only to a teacher of the child's own class.
    assert.equal((await ga.get('/api/v1/guardian/teachers')).data.teachers.length, 1);
    assert.equal((await ga.post('/api/v1/threads', { learnerId: ka, teacherId: id('t2@e.test'), subject: 'Hi', body: 'x' })).status, 403, 'not my child’s teacher');
    assert.equal((await ga.post('/api/v1/threads', { learnerId: kb, teacherId: id('t@e.test'), subject: 'Hi', body: 'x' })).status, 403, 'not my child');
    const th = await ga.post('/api/v1/threads', { learnerId: ka, teacherId: id('t@e.test'), subject: 'Homework', body: 'Asha struggled with fractions.' });
    assert.equal(th.status, 201);
    assert.equal((await t.get('/api/v1/threads')).data.threads[0].unread, 1);
    assert.equal((await gb.get(`/api/v1/threads/${th.data.id}`)).status, 404);
    assert.equal((await client(env.app).get(`/api/v1/threads/${th.data.id}`)).status, 401);
    assert.equal((await o.post('/api/v1/events', { title: 'Bad link', startsOn: day, link: 'javascript:alert(1)' })).status, 400);
    assert.equal((await o.post('/api/v1/events', { title: 'Good link', startsOn: day, link: 'https://school.example/trip.pdf' })).status, 201);
    const read = await t.get(`/api/v1/threads/${th.data.id}`);
    assert.equal(read.data.messages.length, 1);
    assert.equal((await t.get('/api/v1/threads')).data.threads[0].unread, 0);
    assert.equal((await t.post(`/api/v1/threads/${th.data.id}/messages`, { body: 'Happy to help; try the worksheet.' })).status, 201);
    assert.deepEqual(await sent('new_message'), ['ga@e.test', 't@e.test'], 'the teacher is told of the new thread and the parent of the reply');
    assert.equal((await ga.get('/api/v1/threads')).data.threads[0].unread, 1);

    // The office cannot read a private conversation until one side escalates it, and then the view is audited.
    assert.equal((await o.get(`/api/v1/threads/${th.data.id}`)).status, 404);
    assert.equal((await o.get('/api/v1/threads')).data.threads.length, 0);
    assert.equal((await o.post(`/api/v1/threads/${th.data.id}/escalate`)).status, 404);
    assert.equal((await ga.post(`/api/v1/threads/${th.data.id}/escalate`)).status, 200);
    assert.equal((await o.get('/api/v1/threads')).data.threads.length, 1);
    assert.equal((await o.get(`/api/v1/threads/${th.data.id}`)).data.messages.length, 2);
    assert.equal((await o.post(`/api/v1/threads/${th.data.id}/messages`, { body: 'Office here.' })).status, 201);
    assert.ok((await env.db.query(`select 1 from audit_events where action = 'thread.moderator_view'`)).rowCount, 'moderator view is recorded');
  });
});
