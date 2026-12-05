import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { publishDueAnnouncements } from '../src/modules/announcements.ts';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('announcements', () => {
  it('limits teachers to their classes, targets linked families only, tracks reads, and publishes scheduled notices', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Notice School', name: 'Owner', email: 'o@n.test', password: PW, timezone: 'Asia/Kolkata' });
    const a = (await o.post('/api/v1/classes', { name: '8A' })).data.id, b = (await o.post('/api/v1/classes', { name: '8B' })).data.id;
    const ka = (await o.post('/api/v1/learners', { name: 'Asha', externalId: '1' })).data.id, kb = (await o.post('/api/v1/learners', { name: 'Ben', externalId: '2' })).data.id;
    await o.post(`/api/v1/classes/${a}/enrollments`, { learnerId: ka }); await o.post(`/api/v1/classes/${b}/enrollments`, { learnerId: kb });
    for (const [mail, role] of [['t@n.test', 'teacher'], ['ga@n.test', 'guardian'], ['gb@n.test', 'guardian']]) await o.post('/api/v1/users', { email: mail, name: mail[0] + 'x', password: PW, roles: [role] });
    const users = (await o.get('/api/v1/users')).data.users;
    await o.post(`/api/v1/classes/${a}/teachers`, { userId: users.find((u: any) => u.email === 't@n.test').id });
    await o.post(`/api/v1/learners/${ka}/guardians`, { email: 'ga@n.test' }); await o.post(`/api/v1/learners/${kb}/guardians`, { email: 'gb@n.test' });

    const t = client(env.app); await t.post('/api/v1/auth/login', { email: 't@n.test', password: PW });
    assert.equal((await t.post('/api/v1/announcements', { title: 'All', body: 'x', audience: { kind: 'all' } })).status, 403, 'teachers cannot write to everyone');
    assert.equal((await t.post('/api/v1/announcements', { title: 'B', body: 'x', audience: { kind: 'class', classIds: [b] } })).status, 403, 'nor to a class they do not teach');
    const mine = await t.post('/api/v1/announcements', { title: 'Trip', body: 'Bring a hat.', audience: { kind: 'class', classIds: [a] } });
    assert.equal(mine.status, 201);
    const ga = client(env.app), gb = client(env.app);
    await ga.post('/api/v1/auth/login', { email: 'ga@n.test', password: PW }); await gb.post('/api/v1/auth/login', { email: 'gb@n.test', password: PW });
    assert.equal((await ga.get('/api/v1/guardian/announcements')).data.announcements.length, 0, 'drafts are invisible');
    assert.equal((await t.post(`/api/v1/announcements/${mine.data.id}/publish`)).data.learners, 1);
    assert.equal((await t.post(`/api/v1/announcements/${mine.data.id}/publish`)).status, 409);
    assert.equal((await ga.get('/api/v1/guardian/announcements')).data.announcements.length, 1);
    assert.equal((await gb.get('/api/v1/guardian/announcements')).data.announcements.length, 0, 'other class never sees it');
    assert.equal((await env.db.query(`select count(*)::int n from notifications where template = 'announcement'`)).rows[0].n, 1);
    assert.equal((await ga.post(`/api/v1/guardian/announcements/${mine.data.id}/read`)).data.firstRead, true);
    assert.equal((await ga.post(`/api/v1/guardian/announcements/${mine.data.id}/read`)).data.firstRead, false);
    assert.equal((await gb.post(`/api/v1/guardian/announcements/${mine.data.id}/read`)).status, 404, 'a family it was not addressed to cannot mark it read');
    const list = (await t.get('/api/v1/announcements')).data.announcements;
    assert.equal(list[0].recipients, 1);

    // Scheduled for the past: the worker publishes it for the whole school.
    const all = await o.post('/api/v1/announcements', { title: 'Holiday', body: 'Closed Monday.', audience: { kind: 'all' }, publishAt: '2000-01-01T00:00:00Z' });
    assert.equal((await gb.get('/api/v1/guardian/announcements')).data.announcements.length, 0);
    assert.equal(await publishDueAnnouncements(env.db), 1);
    assert.equal((await gb.get('/api/v1/guardian/announcements')).data.announcements.length, 1);
    assert.equal(await publishDueAnnouncements(env.db), 0, 'not published twice');
    void all;
  });
});
