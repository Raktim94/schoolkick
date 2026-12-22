import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { toCsv } from '../src/csv.ts';
import { publicPost } from '../src/publicnet.ts';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

async function school(tag: string) {
  const o = client(env.app);
  const s = await o.post('/api/v1/tenants', { institution: `School ${tag}`, name: 'Owner', email: `o@${tag}.test`, password: PW });
  assert.equal(s.status, 201, JSON.stringify(s.data));
  const id = (await o.post('/api/v1/learners', { name: 'Zoya Unique', externalId: `Z-${tag}` })).data.id as string;
  const tid = (await env.db.query('select tenant_id from users where email = $1', [`o@${tag}.test`])).rows[0].tenant_id as string;
  const owner = (await env.db.query('select id from users where email = $1', [`o@${tag}.test`])).rows[0].id as string;
  return { o, id, tid, owner };
}

describe('erasure and export coverage', () => {
  it('reaches the copies of a learner held outside their record', async () => {
    const s = await school('copies');
    await s.o.post('/api/v1/certificates', { learnerId: s.id, kind: 'bonafide' });
    await env.db.query(`insert into pickup_authorisations (tenant_id, learner_id, person_name, relationship, phone, created_by) values ($1,$2,'Uncle Unique','uncle','9990001112',$3)`, [s.tid, s.id, s.owner]);
    await s.o.put(`/api/v1/learners/${s.id}/profile`, { dob: '2010-01-01' });
    const account = await s.o.post(`/api/v1/learners/${s.id}/portal-account`, { email: 'zoya@copies.test', password: PW });
    assert.ok(account.status < 300, JSON.stringify(account.data));
    const thread = (await env.db.query(`insert into parent_threads (tenant_id, learner_id, guardian_id, teacher_id, subject) values ($1,$2,$3,$3,'About Unique') returning id`, [s.tid, s.id, s.owner])).rows[0].id;
    await env.db.query(`insert into parent_messages (thread_id, tenant_id, sender_id, body) values ($1,$2,$3,'Unique has a cold')`, [thread, s.tid, s.owner]);
    await env.db.query(`insert into hostel_complaints (tenant_id, learner_id, body, created_by) values ($1,$2,'Unique cannot sleep',$3)`, [s.tid, s.id, s.owner]);
    const before = (await s.o.get('/api/v1/export')).data.data;
    assert.equal(before.certificates.length, 1);
    for (const t of ['learner_profiles', 'progress_cards', 'mark_entries', 'consents', 'report_cards', 'contact_channels', 'staff_profiles']) assert.ok(Array.isArray(before[t]), `${t} is in the export`);
    const req = await s.o.post('/api/v1/data-rights/deletion-requests', { learnerId: s.id, requestedBy: 'Parent' });
    const done = await s.o.post(`/api/v1/data-rights/deletion-requests/${req.data.id}/decide`, { decision: 'approve', note: 'Verified' });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    const out = (await s.o.get('/api/v1/export')).data.data;
    const after = JSON.stringify([out.certificates, out.pickup_authorisations, out.parent_threads, out.parent_messages, out.hostel_complaints]);
    assert.ok(!after.includes('Unique') && !after.includes('9990001112'), after);
    const left = (await env.db.query(`select count(*)::int as n from users where tenant_id = $1 and (name like '%Zoya%' or email = 'zoya@copies.test')`, [s.tid])).rows[0].n;
    assert.equal(left, 0, 'learner sign-in was not anonymised');
    await assert.rejects(env.db.query(`update certificates set body = 'changed' where tenant_id = $1`, [s.tid]), /append-only/);
  });

  it('never exports secrets', async () => {
    const s = await school('secrets');
    const key = await s.o.post('/api/v1/api-keys', { name: 'Site', scopes: ['admin'] });
    assert.ok(key.status < 300, JSON.stringify(key.data));
    const text = JSON.stringify((await s.o.get('/api/v1/export')).data);
    for (const bad of ['secret_hash', 'pw_hash', 'token_hash', 'public_token', 'totp_secret', '"secret"']) assert.ok(!text.includes(bad), bad);
    assert.ok(!text.includes(key.data.key ?? key.data.secret));
  });
});

describe('another school’s ids', () => {
  it('are "not found" on every by-id GET, never an empty list', async () => {
    const s = await school('foreign');
    const doc = (await s.o.get('/api/v1/openapi.json')).data;
    const odd: string[] = [];
    for (const [path, ops] of Object.entries<any>(doc.paths)) {
      if (!ops.get || !path.includes('{') || path.includes('/public/') || path.includes('{kind}')) continue;
      const r = await s.o.get(path.replace(/\{\w+\}/g, '11111111-1111-4111-8111-111111111111'));
      if (r.status !== 404 && r.status !== 403) odd.push(`${r.status} ${path}`);
    }
    assert.deepEqual(odd, []);
  });
});

describe('webhook targets', () => {
  it('never include this server’s own network, however the address is written', async () => {
    const s = await school('hooks');
    for (const url of ['https://127.0.0.1/x', 'https://[::1]/x', 'https://[::ffff:127.0.0.1]/x', 'https://[::]/hook', 'https://100.64.0.9/x', 'https://2130706433/x', 'https://[fd00::1]/x', 'https://localhost./x']) {
      const r = await s.o.post('/api/v1/webhooks', { url, events: ['enquiry.created'] });
      assert.equal(r.status, 400, `${url} -> ${r.status}`);
    }
    // A name is checked again when the connection is made, not only when it is saved.
    await assert.rejects(publicPost('https://localhost:1/x', {}, '{}'), /not allowed/);
  });
});

describe('spreadsheet exports', () => {
  it('never hand a spreadsheet a formula, even behind a tab or a line break', () => {
    for (const v of ['=1+1', '+1', '-1', '@x', '\t=1+1', '\r=1+1']) assert.equal(toCsv([[v]]), `"'${v}"\r\n`);
  });
});
