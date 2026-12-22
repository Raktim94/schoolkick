import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { messengerFromEnv } from '../src/messenger.ts';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
let o: ReturnType<typeof client>;
let kid = '', staffId = '', sheet = '';
const learner = async () => (await o.get(`/api/v1/learners/${kid}/360`)).data.profile as { updatedAt: string; address: string } | null;

before(async () => {
  env = await freshApp();
  o = client(env.app);
  await o.post('/api/v1/tenants', { institution: 'Two Editors', name: 'Owner Person', email: 'o@two.test', password: PW, timezone: 'Asia/Kolkata' });
  kid = (await o.post('/api/v1/learners', { name: 'Asha Rao', externalId: 'S1' })).data.id;
  staffId = (await o.post('/api/v1/users', { email: 't@two.test', name: 'Teacher Person', password: PW, roles: ['teacher'] })).data.id;
  const cls = (await o.post('/api/v1/classes', { name: '1A' })).data.id;
  await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: kid });
  const scheme = (await o.post('/api/v1/grading-schemes', { name: 'Std', bands: [{ min: 50, grade: 'A' }, { min: 0, grade: 'B' }] })).data.id;
  const subjectId = (await o.post('/api/v1/subjects', { name: 'Maths' })).data.id;
  sheet = (await o.post('/api/v1/assessments', { classId: cls, subjectId, schemeId: scheme, name: 'Test', maxMarks: 100, weight: 100 })).data.id;
});
after(async () => { await env.close(); });

describe('two people editing the same record', () => {
  it('refuses a learner profile saved on top of a newer one, including two first saves', async () => {
    const put = (address: string, expectedUpdatedAt?: string | null) => o.put(`/api/v1/learners/${kid}/profile`, { address, ...(expectedUpdatedAt !== undefined && { expectedUpdatedAt }) });
    const first = await Promise.all([put('one', null), put('two', null)]);
    assert.deepEqual(first.map((r) => r.status).sort(), [200, 409]);
    const seen = (await learner())!.updatedAt;
    assert.equal((await put('three', seen)).status, 200);
    const late = await put('four', seen);
    assert.equal(late.status, 409);
    assert.equal(late.data.error.code, 'stale');
    assert.equal((await learner())!.address, 'three');
    // Scripts that send no version are not checked.
    assert.equal((await put('five')).status, 200);
  });
  it('does the same for India identifiers and staff records', async () => {
    const seen = (await o.get(`/api/v1/learners/${kid}/india`)).data.updatedAt;
    assert.equal((await o.put(`/api/v1/learners/${kid}/india`, { pen: '12345678901', expectedUpdatedAt: seen })).status, 200);
    assert.equal((await o.put(`/api/v1/learners/${kid}/india`, { pen: '10987654321', expectedUpdatedAt: seen })).status, 409);
    assert.equal((await o.put(`/api/v1/staff/${staffId}/profile`, { department: 'Maths', expectedUpdatedAt: null })).status, 200);
    assert.equal((await o.put(`/api/v1/staff/${staffId}/profile`, { department: 'Art', expectedUpdatedAt: null })).status, 409);
    const member = (await o.get('/api/v1/staff')).data.staff.find((s: { id: string }) => s.id === staffId);
    assert.equal((await o.put(`/api/v1/staff/${staffId}/profile`, { department: 'Art', expectedUpdatedAt: member.updatedAt })).status, 200);
  });
  it('refuses a mark typed over someone else’s, and names the learner', async () => {
    const put = (score: number, was: unknown) => o.put(`/api/v1/assessments/${sheet}/marks`, { entries: [{ learnerId: kid, status: 'scored', score, was }] });
    assert.equal((await put(40, null)).status, 200);
    const late = await put(70, null);
    assert.equal(late.status, 409);
    assert.deepEqual(late.data.error.details, { learnerId: kid });
    assert.equal((await put(40, null)).status, 200);                                   // same value: nothing to lose
    assert.equal((await put(70, { status: 'scored', score: 40 })).status, 200);
  });
});

describe('WhatsApp through Meta', () => {
  const sent: { url: string; init: RequestInit }[] = [];
  const post = (async (url: string, init: RequestInit) => { sent.push({ url, init }); return new Response('{}', { status: 200 }); }) as unknown as typeof fetch;
  it('sends an approved template with the text as its one parameter', async () => {
    const m = messengerFromEnv({ WHATSAPP_TOKEN: 'tok', WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_TEMPLATE: 'school_notice' }, post);
    assert.equal(m.configured, true);
    await m.send('whatsapp', '+919999999999', 'Fees\n\nare   due');
    assert.equal(sent[0]!.url, 'https://graph.facebook.com/v27.0/123/messages');
    const body = JSON.parse(String(sent[0]!.init.body));
    assert.equal(body.template.name, 'school_notice');
    assert.equal(body.template.components[0].parameters[0].text, 'Fees are due');
    await assert.rejects(() => m.send('sms', '+919999999999', 'x'), /no provider/);
  });
  it('still uses the webhook for SMS when both are set', async () => {
    sent.length = 0;
    const m = messengerFromEnv({ WHATSAPP_TOKEN: 'tok', WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_TEMPLATE: 't', MESSAGE_WEBHOOK_URL: 'https://sms.example/send' }, post);
    await m.send('sms', '+919999999999', 'hello');
    assert.equal(sent[0]!.url, 'https://sms.example/send');
  });
});
