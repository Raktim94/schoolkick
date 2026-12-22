import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { deliverDue } from '../src/notify.ts';
import { isoDate, mapGrid, minorUnits } from '../src/importmap.ts';
import { messengerFromEnv } from '../src/messenger.ts';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
let owner: ReturnType<typeof client>, parent: ReturnType<typeof client>, other: ReturnType<typeof client>;
let learner = '', guardianId = '', teacherless: ReturnType<typeof client>;

before(async () => {
  env = await freshApp();
  owner = client(env.app); parent = client(env.app); other = client(env.app); teacherless = client(env.app);
  await owner.post('/api/v1/tenants', { institution: 'Gap School', name: 'Owner Person', email: 'o@gap.test', password: PW, timezone: 'Asia/Kolkata' });
  await other.post('/api/v1/tenants', { institution: 'Other School', name: 'Other Owner', email: 'o@other.test', password: PW, timezone: 'Asia/Kolkata' });
  learner = (await owner.post('/api/v1/learners', { name: 'Asha Rao', externalId: 'S-1' })).data.id;
  guardianId = (await owner.post('/api/v1/users', { name: 'Meera Rao', email: 'm@gap.test', password: PW, roles: ['guardian'] })).data.id;
  await owner.post(`/api/v1/learners/${learner}/guardians`, { email: 'm@gap.test' });
  await owner.post('/api/v1/users', { name: 'Tara T', email: 't@gap.test', password: PW, roles: ['teacher'] });
  await parent.post('/api/v1/auth/login', { email: 'm@gap.test', password: PW });
  await teacherless.post('/api/v1/auth/login', { email: 't@gap.test', password: PW });
});
after(async () => { await env.close(); });

describe('profile history', () => {
  it('keeps the previous values, restores them, and records nothing when nothing changed', async () => {
    const url = `/api/v1/learners/${learner}/profile`;
    await owner.put(url, { address: 'First street' });
    await owner.put(url, { address: 'Second street' });
    await owner.put(url, { address: 'Second street' });
    const list = (await owner.get(`${url}/history`)).data.entries;
    assert.equal(list.length, 2);
    assert.equal(list[0].previous.address, 'First street');
    assert.equal((await owner.post(`${url}/history/${list[0].id}/restore`)).status, 200);
    assert.equal((await owner.get(`/api/v1/learners/${learner}/360`)).data.profile.address, 'First street');
    assert.equal((await other.get(`${url}/history`)).status, 404, 'another school sees nothing');
    assert.equal((await other.post(`${url}/history/${list[0].id}/restore`)).status, 404);
    assert.equal((await parent.get(`${url}/history`)).status, 403);
  });
});

describe('India identifiers', () => {
  it('will not store an APAAR ID without a PEN and, for a minor, parental consent', async () => {
    const url = `/api/v1/learners/${learner}/india`;
    assert.equal((await owner.put(url, { apaarId: '123456789012' })).data.error.code, 'pen_required');
    assert.equal((await owner.put(url, { pen: '12345678901', apaarId: '123456789012' })).data.error.code, 'consent_required');
    assert.equal((await owner.put(url, { pen: '12345678901', apaarId: '12345' })).status, 400);
    await owner.post(`/api/v1/learners/${learner}/apaar-consent`, { granted: true, givenBy: 'Meera Rao' });
    assert.equal((await owner.put(url, { pen: '1234 5678 901', apaarId: '1234 5678 9012' })).status, 200);
    assert.match((await owner.get('/api/v1/compliance/india/export')).status.toString(), /200/);
  });
  it('leaves the ID out of the export once consent is withdrawn and counts what is missing', async () => {
    const csv = async () => (await owner.bytes('/api/v1/compliance/india/export')).body.toString();
    assert.match(await csv(), /123456789012/);
    await owner.post(`/api/v1/learners/${learner}/apaar-consent`, { granted: false, givenBy: 'Meera Rao' });
    assert.doesNotMatch(await csv(), /123456789012/);
    const report = (await owner.get('/api/v1/compliance/india/report')).data;
    assert.equal(report.total, 1);
    assert.ok(report.missing['date of birth'] === 1 && report.missing.class === 1);
    const s = await owner.put('/api/v1/compliance/india/school', { udiseCode: '123456' });
    assert.equal(s.data?.warnings?.length, 1, JSON.stringify([s.status, s.data]));
    assert.equal((await teacherless.get('/api/v1/compliance/india/report')).status, 403);
  });
});

describe('progress card', () => {
  const card = { period: 'Term 1', stage: 'middle', areas: [{ area: 'Mathematics', levels: { awareness: 'proficient', sensitivity: '', creativity: 'advanced' } }] };
  it('stays with the school until published, then the linked parent can read it, and is locked', async () => {
    assert.equal((await teacherless.put(`/api/v1/learners/${learner}/progress-cards`, card)).status, 404, 'not a teacher of this learner');
    const id = (await owner.put(`/api/v1/learners/${learner}/progress-cards`, card)).data.id;
    assert.equal((await parent.get(`/api/v1/progress-cards/${id}`)).status, 404);
    // Two people editing: a save must name the version it started from.
    const seen = (await owner.get(`/api/v1/progress-cards/${id}`)).data.updatedAt;
    assert.equal((await owner.put(`/api/v1/learners/${learner}/progress-cards`, card)).data.error.code, 'changed', 'a "new" card cannot replace an existing one');
    assert.equal((await owner.put(`/api/v1/learners/${learner}/progress-cards`, { ...card, updatedAt: seen })).status, 200);
    assert.equal((await owner.put(`/api/v1/learners/${learner}/progress-cards`, { ...card, updatedAt: seen })).data.error.code, 'changed', 'a stale copy is refused');
    assert.equal((await owner.post(`/api/v1/progress-cards/${id}/publish`)).status, 200);
    assert.equal((await parent.get(`/api/v1/progress-cards/${id}`)).data.content.areas[0].levels.creativity, 'advanced');
    assert.equal((await parent.get('/api/v1/guardian/progress-cards')).data.cards.length, 1);
    assert.equal((await other.get(`/api/v1/progress-cards/${id}`)).status, 404);
    assert.equal((await owner.put(`/api/v1/learners/${learner}/progress-cards`, card)).data.error.code, 'published');
    await owner.post(`/api/v1/progress-cards/${id}/reopen`);
    assert.equal((await owner.put(`/api/v1/learners/${learner}/progress-cards`, { ...card, areas: [{ area: 'X', levels: { awareness: 'great' } }] })).status, 400);
  });
});

describe('import from another system', () => {
  it('reads a title-rowed outstanding list with day-first dates and formatted money', async () => {
    const csv = 'Gap School\nOutstanding as on 1 April\nAdmission No,Particulars,Closing Balance,Due Date\nS-1,Asha Rao,"5,000.50 Dr",31/03/2027\n';
    const r = (await owner.raw('POST', '/api/v1/imports/preview?kind=fees', csv, { 'content-type': 'text/csv' })).data;
    assert.deepEqual(r.issues, []);
    await owner.post(`/api/v1/imports/${r.batchId}/apply`);
    const slips = (await owner.get('/api/v1/fees/slips')).data.slips;
    assert.equal(slips[0].invoices[0].dueMinor, 500050);
    assert.equal(slips[0].invoices[0].dueDate, '2027-03-31');
  });
  it('asks which column is which when it cannot tell, and accepts the answer', async () => {
    const csv = 'Ward,Sec\nBen Roy,6A\n';
    const first = await owner.raw('POST', '/api/v1/imports/preview?kind=learners', csv, { 'content-type': 'text/csv' });
    assert.equal(first.status, 400);
    assert.deepEqual(first.data.error.columns.headers, ['Ward', 'Sec']);
    const map = encodeURIComponent(JSON.stringify({ name: 'Ward', class: 'Sec' }));
    const second = (await owner.raw('POST', `/api/v1/imports/preview?kind=learners&map=${map}`, csv, { 'content-type': 'text/csv' })).data;
    assert.equal(second.canApply, true);
    assert.deepEqual(second.mapping, { name: 'Ward', class: 'Sec' });
  });
  it('never turns a credit balance into money owed, and keeps row numbers from the file', async () => {
    const r = (await owner.raw('POST', '/api/v1/imports/preview?kind=fees', 'Title\nAdmission No,Amount,Due Date\nS-1,200 Cr,2027-01-01\n', { 'content-type': 'text/csv' })).data;
    assert.equal(r.issues[0].row, 3);
    assert.equal(minorUnits('200 Cr'), '-20000');
    assert.equal(isoDate('31-Mar-27'), '2027-03-31');
    assert.equal(isoDate('31/02/2027'), '31/02/2027');
    assert.equal(mapGrid('classes', [['Class'], ['6A']]).grid[0]![0], 'name');
  });
});

describe('phone messages', () => {
  const off = { configured: false, send: async () => {} };
  it('needs a consent note and a full number, and reaches a family when email is not set up', async () => {
    assert.equal((await owner.put(`/api/v1/users/${guardianId}/messaging`, { channel: 'sms', phone: '+919800000000' })).status, 400);
    assert.equal((await owner.put(`/api/v1/users/${guardianId}/messaging`, { channel: 'sms', phone: '98000', consentNote: 'Signed form' })).status, 400);
    assert.equal((await owner.put(`/api/v1/users/${guardianId}/messaging`, { channel: 'whatsapp', phone: '+91 98000 00000', consentNote: 'Signed form' })).status, 200);
    assert.equal((await other.put(`/api/v1/users/${guardianId}/messaging`, { channel: 'sms', phone: '+919800000000', consentNote: 'x y z' })).status, 404);
    await env.db.query(`insert into notifications (tenant_id, recipient_user_id, learner_id, template, dedupe_key) select tenant_id, $1, $2, 'fee_reminder', 'gap-1' from users where id = $1`, [guardianId, learner]);
    const sent: string[][] = [];
    const r = await deliverDue(env.db, off, 'http://x.test', new Date(Date.now() + 1000), 25, undefined, { configured: true, send: async (...a) => { sent.push(a); } });
    assert.equal(r.sent, 1);
    assert.equal(sent[0]![0], 'whatsapp'); assert.equal(sent[0]![1], '+919800000000');
    assert.doesNotMatch(sent[0]![2]!, /Asha/, 'no learner names leave the system');
  });
  it('retries when the provider refuses', async () => {
    await env.db.query(`insert into notifications (tenant_id, recipient_user_id, learner_id, template, dedupe_key) select tenant_id, $1, $2, 'fee_reminder', 'gap-2' from users where id = $1`, [guardianId, learner]);
    const failing = messengerFromEnv({ MESSAGE_WEBHOOK_URL: 'https://sms.example/send' }, async () => new Response('', { status: 500 }));
    const r = await deliverDue(env.db, off, 'http://x.test', new Date(Date.now() + 1000), 25, undefined, failing);
    assert.equal(r.failed, 1);
    assert.equal((await env.db.query(`select status from notifications where dedupe_key = 'gap-2'`)).rows[0].status, 'pending');
  });
});

describe('erasure', () => {
  it('removes history, identifiers and progress cards with the person', async () => {
    const id = (await owner.post('/api/v1/data-rights/deletion-requests', { learnerId: learner, requestedBy: 'Meera Rao' })).data.id;
    assert.equal((await owner.post(`/api/v1/data-rights/deletion-requests/${id}/decide`, { decision: 'approve', note: 'Asked in writing' })).status, 200);
    const one = async (sql: string) => (await env.db.query(sql)).rows[0].n;
    assert.equal(await one('select count(*)::int n from profile_history'), 0);
    assert.equal(await one('select count(*)::int n from progress_cards'), 0);
    assert.equal(await one('select count(*)::int n from learner_profiles where pen is not null or apaar_id is not null'), 0);
    assert.equal(await one('select count(*)::int n from contact_channels'), 0);
  });
});
