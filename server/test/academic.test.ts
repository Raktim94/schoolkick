import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('academic years and rollover', () => {
  it('plans overlapping years, allows one active, maps classes, rolls over atomically and idempotently, and archives read-only', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Year School', name: 'Owner Person', email: 'o@year.test', password: PW, timezone: 'Asia/Kolkata' });
    const y1 = (await o.post('/api/v1/academic/years', { name: '2026-27', startsOn: '2026-04-01', endsOn: '2027-03-31' })).data.id;
    const y2 = (await o.post('/api/v1/academic/years', { name: '2027-28', startsOn: '2027-04-01', endsOn: '2028-03-31' })).data.id;
    const y3 = await o.post('/api/v1/academic/years', { name: '2026-27 alt', startsOn: '2026-10-01', endsOn: '2027-09-30' }); // overlaps y1 and y2: allowed while only planning
    assert.equal(y3.status, 201);
    assert.equal((await o.post('/api/v1/academic/years', { name: '2026-27', startsOn: '2026-04-01', endsOn: '2027-03-31' })).status, 409);
    assert.equal((await o.post('/api/v1/academic/years', { name: 'bad', startsOn: '2027-01-01', endsOn: '2026-01-01' })).status, 400);
    assert.equal((await o.post(`/api/v1/academic/years/${y1}/status`, { status: 'active' })).status, 200);
    assert.equal((await o.post(`/api/v1/academic/years/${y2}/status`, { status: 'active' })).status, 409);

    assert.equal((await o.post(`/api/v1/academic/years/${y1}/terms`, { name: 'Term 1', startsOn: '2026-04-01', endsOn: '2026-09-30' })).status, 201);
    assert.equal((await o.post(`/api/v1/academic/years/${y1}/terms`, { name: 'Term X', startsOn: '2026-09-01', endsOn: '2026-12-31' })).status, 409); // overlaps
    assert.equal((await o.post(`/api/v1/academic/years/${y1}/terms`, { name: 'Late', startsOn: '2027-04-01', endsOn: '2027-05-01' })).status, 400); // outside year
    assert.equal((await o.post(`/api/v1/academic/years/${y1}/holidays`, { day: '2026-10-02', name: 'Gandhi Jayanti' })).status, 201);

    const c5 = (await o.post('/api/v1/classes', { name: '5A' })).data.id, c6 = (await o.post('/api/v1/classes', { name: '6A' })).data.id;
    const c8 = (await o.post('/api/v1/classes', { name: '8A' })).data.id;
    for (const id of [c5, c6, c8]) assert.equal((await o.post(`/api/v1/classes/${id}/year`, { yearId: y1 })).status, 200);
    const n5 = (await o.post('/api/v1/classes', { name: '5A (2027)' })).data.id, n6 = (await o.post('/api/v1/classes', { name: '6A (2027)' })).data.id;
    for (const id of [n5, n6]) await o.post(`/api/v1/classes/${id}/year`, { yearId: y2 });
    const ids: string[] = [];
    for (const [n, cls] of [['Asha', c5], ['Ben', c5], ['Chitra', c6], ['Dev', c8]] as const) {
      const id = (await o.post('/api/v1/learners', { name: `${n} Demo`, externalId: n })).data.id; ids.push(id);
      await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: id });
    }
    const body = { fromYearId: y1, toYearId: y2, mappings: [{ fromClassId: c5, toClassId: n6 }, { fromClassId: c6, toClassId: null }], overrides: [{ learnerId: ids[1], action: 'retain', toClassId: n5 }] };
    // 8A has no mapping: preview refuses to commit
    const bad = await o.post('/api/v1/academic/rollover/preview', body);
    assert.equal(bad.data.canCommit, false); assert.match(bad.data.problems.join(), /8A has no mapping/);
    const commitBad = await o.post('/api/v1/academic/rollover/commit', { ...body, idempotencyKey: 'key-one-1234' });
    assert.equal(commitBad.status, 400);
    assert.equal(Number((await env.db.query('select count(*) from enrollments where class_id = any($1)', [[n5, n6]])).rows[0].count), 0, 'a refused rollover changes nothing');

    const good = { ...body, mappings: [...body.mappings, { fromClassId: c8, toClassId: null }] };
    const prev = await o.post('/api/v1/academic/rollover/preview', good);
    assert.equal(prev.data.canCommit, true); assert.deepEqual(prev.data.totals, { promote: 1, retain: 1, graduate: 2, skipped: 0 });
    assert.equal(Number((await env.db.query('select count(*) from enrollments where class_id = any($1)', [[n5, n6]])).rows[0].count), 0, 'preview changes nothing');
    const done = await o.post('/api/v1/academic/rollover/commit', { ...good, idempotencyKey: 'key-one-1234' });
    assert.equal(done.status, 201); assert.equal(done.data.enrolled, 2);
    const left = (await o.get('/api/v1/learners/left')).data.learners as { name: string; reason: string }[];
    assert.equal(left.length, 2, 'graduates are recorded as having left'); assert.match(left[0]!.reason, /^Graduated/);
    const again = await o.post('/api/v1/academic/rollover/commit', { ...good, idempotencyKey: 'key-one-1234' });
    assert.equal(again.data.repeated, true);
    assert.equal(Number((await env.db.query('select count(*) from enrollments where class_id = any($1)', [[n5, n6]])).rows[0].count), 2);
    assert.equal((await o.post('/api/v1/academic/rollover/commit', { ...good, idempotencyKey: 'different-key-99' })).status, 409);
    // old year's enrolments are untouched
    assert.equal(Number((await env.db.query('select count(*) from enrollments where class_id = any($1)', [[c5, c6, c8]])).rows[0].count), 4);

    // archive: history is readable, writes are refused
    const reg = (await o.get(`/api/v1/classes/${c5}/attendance`)).data;
    await o.put(`/api/v1/classes/${c5}/attendance`, { day: '2026-06-01', marks: reg.roster.map((r: any) => ({ learnerId: r.learnerId, status: 'present' })) });
    assert.equal((await o.post(`/api/v1/academic/years/${y1}/status`, { status: 'archived' })).status, 200);
    assert.equal((await o.get(`/api/v1/classes/${c5}/attendance?day=2026-06-01`)).status, 200);
    assert.equal((await o.put(`/api/v1/classes/${c5}/attendance`, { day: '2026-06-02', marks: [{ learnerId: reg.roster[0].learnerId, status: 'absent' }] })).status, 409);
    assert.equal((await o.post(`/api/v1/academic/years/${y1}/status`, { status: 'active' })).status, 409);
    assert.equal((await o.post(`/api/v1/academic/years/${y1}/terms`, { name: 'Z', startsOn: '2027-01-01', endsOn: '2027-01-31' })).status, 409);
    const list = (await o.get('/api/v1/academic/years')).data.years;
    assert.equal(list.find((y: any) => y.id === y1).terms.length, 1);
  });
  it('keeps years private to each institution and the rollover owner-only', async () => {
    const a = client(env.app), b = client(env.app);
    await a.post('/api/v1/tenants', { institution: 'A Year', name: 'Owner A', email: 'a@y2.test', password: PW });
    await b.post('/api/v1/tenants', { institution: 'B Year', name: 'Owner B', email: 'b@y2.test', password: PW });
    const y = (await a.post('/api/v1/academic/years', { name: 'Y', startsOn: '2026-04-01', endsOn: '2027-03-31' })).data.id;
    assert.equal((await b.post(`/api/v1/academic/years/${y}/terms`, { name: 'T', startsOn: '2026-04-01', endsOn: '2026-05-01' })).status, 404);
    assert.deepEqual((await b.get('/api/v1/academic/years')).data.years, []);
    await a.post('/api/v1/users', { email: 'r@y2.test', name: 'Reg One', password: PW, roles: ['registrar'] });
    const r = client(env.app); await r.post('/api/v1/auth/login', { email: 'r@y2.test', password: PW });
    assert.equal((await r.post('/api/v1/academic/rollover/commit', { fromYearId: y, toYearId: y, idempotencyKey: 'abcdefgh1' })).status, 403);
  });
});
