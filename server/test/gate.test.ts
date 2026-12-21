import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('gate', () => {
  it('blocks restricted people from pickup, signs single-use short-lived QR codes, and logs visitors and pickups', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Gate School', name: 'Owner', email: 'o@g.test', password: PW, timezone: 'Asia/Kolkata' });
    const cls = (await o.post('/api/v1/classes', { name: '3A' })).data.id;
    const kid = (await o.post('/api/v1/learners', { name: 'Asha', externalId: '1' })).data.id;
    await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: kid });
    for (const m of ['mum@g.test', 'ex@g.test']) await o.post('/api/v1/users', { email: m, name: m === 'ex@g.test' ? 'Rohan Restricted' : 'Mira Mum', password: PW, roles: ['guardian'] });
    await o.put(`/api/v1/learners/${kid}/household/guardians`, { email: 'mum@g.test', purpose: 'Mother', authorizedBy: 'Form' });
    await o.put(`/api/v1/learners/${kid}/household/guardians`, { email: 'ex@g.test', kind: 'restricted', purpose: 'Court order', authorizedBy: 'Principal' });
    const exId = (await o.get('/api/v1/users')).data.users.find((u: any) => u.email === 'ex@g.test').id;

    // Pickup: a restricted person is refused by account and by typed name.
    assert.equal((await o.post(`/api/v1/learners/${kid}/pickup`, { personName: 'Rohan Restricted', relationship: 'Father', userId: exId })).status, 409);
    assert.equal((await o.post(`/api/v1/learners/${kid}/pickup`, { personName: 'rohan restricted', relationship: 'Father' })).status, 409, 'same name typed in as an outsider');
    const auth = (await o.post(`/api/v1/learners/${kid}/pickup`, { personName: 'Uncle Vik', relationship: 'Uncle' })).data.id;
    assert.equal((await o.get(`/api/v1/learners/${kid}/pickup`)).data.authorised.length, 1);
    assert.equal((await o.post('/api/v1/gate/pickups', { learnerId: kid, authorisationId: auth })).data.to, 'Uncle Vik');
    await o.post(`/api/v1/pickup/${auth}/revoke`, { reason: 'Family request' });
    assert.equal((await o.post('/api/v1/gate/pickups', { learnerId: kid, authorisationId: auth })).status, 409, 'revoked authorisation releases nobody');

    // Visitors.
    const v = (await o.post('/api/v1/gate/visitors', { name: 'Vendor', purpose: 'Deliver books', badgeNo: '12' })).data.id;
    assert.equal((await o.get('/api/v1/gate/visitors?open=1')).data.visitors.length, 1);
    assert.equal((await o.post(`/api/v1/gate/visitors/${v}/out`)).status, 200);
    assert.equal((await o.post(`/api/v1/gate/visitors/${v}/out`)).status, 404);
    assert.equal((await o.get('/api/v1/gate/visitors?open=1')).data.visitors.length, 0);

    // QR: only a linked guardian gets a code; it works once and marks present.
    const mum = client(env.app); await mum.post('/api/v1/auth/login', { email: 'mum@g.test', password: PW });
    const ex = client(env.app); await ex.post('/api/v1/auth/login', { email: 'ex@g.test', password: PW });
    assert.equal((await ex.get(`/api/v1/guardian/qr/${kid}`)).status, 404, 'restricted person has no code');
    const { token } = (await mum.get(`/api/v1/guardian/qr/${kid}`)).data;
    assert.equal((await o.post('/api/v1/gate/scan', { token: token.slice(0, -2) + 'xx' })).status, 400, 'tampered signature');
    const scan = await o.post('/api/v1/gate/scan', { token });
    assert.equal(scan.status, 200); assert.equal(scan.data.markedPresent, true);
    assert.equal((await o.post('/api/v1/gate/scan', { token })).status, 409, 'replay refused');
    assert.equal((await env.db.query('select count(*)::int n from attendance_events')).rows[0].n, 1);
    const second = (await mum.get(`/api/v1/guardian/qr/${kid}`)).data.token;
    assert.equal((await o.post('/api/v1/gate/scan', { token: second })).data.markedPresent, false, 'already marked today');
    // Expired code.
    const [pl, sg] = (await mum.get(`/api/v1/guardian/qr/${kid}`)).data.token.split('.');
    const old = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(pl, 'base64url').toString()), e: 1 })).toString('base64url');
    assert.equal((await o.post('/api/v1/gate/scan', { token: `${old}.${sg}` })).status, 400, 'edited expiry breaks the signature');

    // A child with no card yet is a normal state for the family, not an error.
    const none = await mum.get(`/api/v1/guardian/id-card/${kid}`);
    assert.equal(none.status, 200); assert.equal(none.data.issued, false);

    // ID cards: signed, revocable, never a check-in code.
    const card = await o.post(`/api/v1/learners/${kid}/id-card`, {});
    assert.equal(card.status, 200); assert.equal(card.data.serial, 1);
    const ok = await o.post('/api/v1/gate/verify-card', { token: card.data.token });
    assert.equal(ok.status, 200); assert.equal(ok.data.valid, true);
    const [cp, cs] = card.data.token.split('.');
    assert.equal((await o.post('/api/v1/gate/verify-card', { token: `${cp}.${cs.slice(0, -2)}xx` })).status, 400, 'tampered signature');
    assert.equal((await o.post('/api/v1/gate/scan', { token: card.data.token })).status, 400, 'a card is not a check-in code');
    const card2 = await o.post(`/api/v1/learners/${kid}/id-card`, { reason: 'Lost' });
    assert.equal(card2.data.serial, 2);
    assert.equal((await o.post('/api/v1/gate/verify-card', { token: card.data.token })).status, 409, 'replaced card is refused');
    assert.equal((await o.post('/api/v1/gate/verify-card', { token: card2.data.token })).status, 200);

    const mine = await mum.get(`/api/v1/guardian/id-card/${kid}`);
    assert.equal(mine.status, 200); assert.equal(mine.data.issued, true); assert.equal(mine.data.serial, 2, 'the family sees the current card only');
    assert.equal((await o.post('/api/v1/gate/verify-card', { token: mine.data.token })).status, 200, 'and it verifies at the gate');
    assert.equal((await ex.get(`/api/v1/guardian/id-card/${kid}`)).status, 404);

    // Scanning a card can take attendance, once, and only by staff. The card is still not a check-in code for families.
    const kid2 = (await o.post('/api/v1/learners', { name: 'Bela', externalId: '2' })).data.id;
    await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: kid2 });
    const oldCard = (await o.post(`/api/v1/learners/${kid2}/id-card`, {})).data.token;
    const live2 = (await o.post(`/api/v1/learners/${kid2}/id-card`, { reason: 'Lost' })).data.token;
    assert.equal((await mum.post('/api/v1/gate/scan-card', { token: live2 })).status, 403, 'a family member cannot take attendance with a card');
    assert.equal((await o.post('/api/v1/gate/scan-card', { token: `${live2.split('.')[0]}.${live2.split('.')[1].slice(0, -2)}xx` })).status, 400, 'tampered card');
    assert.equal((await o.post('/api/v1/gate/scan-card', { token: oldCard })).status, 409, 'the replaced card marks nobody present');
    const only = await o.post('/api/v1/gate/scan-card', { token: live2, markAttendance: false });
    assert.equal(only.status, 200); assert.equal(only.data.markedPresent, false); assert.equal(only.data.attendanceTaken, false);
    assert.equal((await env.db.query('select count(*)::int n from attendance_events where learner_id = $1', [kid2])).rows[0].n, 0, 'identify-only mode records nothing');
    const first = await o.post('/api/v1/gate/scan-card', { token: live2 });
    assert.equal(first.status, 200); assert.equal(first.data.markedPresent, true); assert.equal(first.data.learner, 'Bela');
    const again = await o.post('/api/v1/gate/scan-card', { token: live2 });
    assert.equal(again.data.markedPresent, false); assert.equal(again.data.alreadyToday, 'present', 'a second scan never doubles the mark');
    assert.equal((await env.db.query(`select count(*)::int n from attendance_events where learner_id = $1`, [kid2])).rows[0].n, 1);
    assert.equal((await env.db.query('select count(*)::int n from id_card_scans')).rows[0].n, 3);
    await env.db.query(`update learners set archived = true where id = $1`, [kid2]);
    assert.equal((await o.post('/api/v1/gate/scan-card', { token: live2 })).status, 409, 'a learner who has left cannot be marked');

    // Early leave.
    const er = await mum.post('/api/v1/guardian/early-leave', { learnerId: kid, reason: 'Dentist', leaveOn: '2999-01-01', leaveAt: '13:30' });
    assert.equal(er.status, 201);
    assert.equal((await ex.post('/api/v1/guardian/early-leave', { learnerId: kid, reason: 'x', leaveOn: '2999-01-01', leaveAt: '13:30' })).status, 404);
    assert.equal((await o.post(`/api/v1/gate/early-leave/${er.data.id}/decide`, { decision: 'approved' })).status, 200);
    assert.equal((await o.post(`/api/v1/gate/early-leave/${er.data.id}/decide`, { decision: 'rejected' })).status, 409);
    const rep = (await o.get('/api/v1/gate/report')).data;
    assert.equal(rep.visitors, 1); assert.equal(rep.pickups, 1); assert.equal(rep.scans, 2); assert.equal(rep.cardScans, 3);
  });
});
