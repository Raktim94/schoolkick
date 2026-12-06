import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });
const A = '/api/v1';
async function school(name: string) {
  const o = client(env.app);
  await o.post(`${A}/tenants`, { institution: name, name: 'Owner', email: `o@${name}.test`, password: PW, timezone: 'Asia/Kolkata' });
  const tid = (await env.db.query('select tenant_id from users where email = $1', [`o@${name}.test`])).rows[0].tenant_id as string;
  return { o, tid };
}
const kid = async (s: { o: ReturnType<typeof client>; tid: string }, n: string, guardian?: string) => {
  const id = (await s.o.post(`${A}/learners`, { name: n, externalId: n })).data.id as string;
  if (guardian) {
    await s.o.post(`${A}/users`, { email: guardian, name: 'P ' + n, password: PW, roles: ['guardian'] });
    await env.db.query('insert into guardianships (tenant_id, user_id, learner_id) select $1, id, $3 from users where email = $2', [s.tid, guardian, id]);
  }
  return id;
};

describe('hostel', () => {
  it('never double-allocates a bed, keeps history, and tells guardians of a minor’s outpass', async () => {
    const s = await school('hostel'), o = s.o;
    const block = (await o.post(`${A}/hostel/blocks`, { name: 'Block A' })).data.id;
    assert.equal((await o.post(`${A}/hostel/blocks`, { name: 'Block A' })).status, 400);
    assert.equal((await o.post(`${A}/hostel/rooms`, { blockId: block, name: '101', beds: 2 })).data.beds, 2);
    const beds = (await o.get(`${A}/hostel/beds`)).data.beds;
    const a = await kid(s, 'Asha', 'pa@h.test'), b = await kid(s, 'Ben'), c = await kid(s, 'Cy');
    assert.equal((await o.post(`${A}/hostel/allocations`, { learnerId: a, bedId: beds[0].id })).status, 201);
    assert.equal((await o.post(`${A}/hostel/allocations`, { learnerId: b, bedId: beds[0].id })).status, 409);
    assert.equal((await o.post(`${A}/hostel/allocations`, { learnerId: a, bedId: beds[1].id })).status, 201, 'moving frees the old bed');
    assert.equal((await o.post(`${A}/hostel/allocations`, { learnerId: b, bedId: beds[0].id })).status, 201);
    assert.equal((await o.get(`${A}/hostel/allocations/history?learnerId=${a}`)).data.history.length, 2);
    const soon = new Date(Date.now() + 3600e3).toISOString(), later = new Date(Date.now() + 7200e3).toISOString();
    const op = (await o.post(`${A}/hostel/outpasses`, { learnerId: a, leaveAt: soon, returnBy: later, reason: 'Family function' })).data.id;
    const ok = await o.post(`${A}/hostel/outpasses/${op}/decide`, { decision: 'approve' });
    assert.equal(ok.data.guardianNotified, true);
    assert.equal((await env.db.query(`select count(*)::int n from notifications where template = 'outpass'`)).rows[0].n, 1);
    const op2 = (await o.post(`${A}/hostel/outpasses`, { learnerId: c, leaveAt: soon, returnBy: later, reason: 'Trip' })).data.id;
    assert.equal((await o.post(`${A}/hostel/outpasses/${op2}/decide`, { decision: 'approve' })).status, 409, 'a minor with nobody to notify cannot be approved');
  });
});

describe('welfare', () => {
  it('audits health reads, shows teachers only a minimal alert, and keeps other schools out', async () => {
    const s = await school('care'), o = s.o, l = await kid(s, 'Asha', 'p@care.test');
    await o.post(`${A}/welfare/health-notes`, { learnerId: l, kind: 'allergy', body: 'Peanuts, carries an EpiPen' });
    await o.get(`${A}/welfare/health-notes?learnerId=${l}`);
    assert.equal((await env.db.query(`select count(*)::int n from audit_events where tenant_id = $1 and action = 'health.read'`, [s.tid])).rows[0].n, 1);
    await o.post(`${A}/users`, { email: 't@care.test', name: 'Teach', password: PW, roles: ['teacher'] });
    const t = client(env.app); await t.post(`${A}/auth/login`, { email: 't@care.test', password: PW });
    const ar = await t.get(`${A}/welfare/alerts`); const alerts = ar.data.alerts;
    assert.equal(alerts.length, 1); assert.equal(alerts[0].kind, 'allergy'); assert.ok(!JSON.stringify(alerts).includes('Peanuts'));
    assert.equal((await t.get(`${A}/welfare/health-notes?learnerId=${l}`)).status, 403);
    assert.equal((await t.get(`${A}/welfare/incidents`)).status, 403);
    const inc = (await o.post(`${A}/welfare/incidents`, { learnerId: l, kind: 'discipline', severity: 'medium', description: 'Fight at break', notifyGuardian: true })).data.id;
    assert.equal((await env.db.query(`select count(*)::int n from notifications where template = 'incident_notice'`)).rows[0].n, 1);
    assert.equal((await o.post(`${A}/welfare/incidents/${inc}/action`, { actionTaken: 'Counselled' })).status, 200);
    const other = await school('care2');
    assert.equal((await other.o.get(`${A}/welfare/health-notes?learnerId=${l}`)).status, 404);
  });
});

describe('inventory', () => {
  it('never lets stock go negative and needs a different owner to approve a purchase', async () => {
    const s = await school('inv'), o = s.o;
    const item = (await o.post(`${A}/inventory/items`, { name: 'Chalk', reorderLevel: 5 })).data.id;
    assert.equal((await o.post(`${A}/inventory/moves`, { itemId: item, qty: 10, reason: 'Delivery' })).data.onHand, 10);
    assert.equal((await o.post(`${A}/inventory/moves`, { itemId: item, qty: -11, reason: 'Class use' })).status, 409);
    assert.equal((await o.post(`${A}/inventory/moves`, { itemId: item, qty: -6, reason: 'Class use' })).data.onHand, 4);
    assert.equal((await o.get(`${A}/inventory/items`)).data.items[0].low, true);
    await assert.rejects(env.db.query(`update inv_moves set qty = 100`));
    const pr = (await o.post(`${A}/inventory/purchase-requests`, { description: 'Projector', qty: 1, estCostMinor: 4500000 })).data.id;
    assert.equal((await o.post(`${A}/inventory/purchase-requests/${pr}/decide`, { decision: 'approve' })).status, 403, 'not your own request');
    await o.post(`${A}/users`, { email: 'o2@inv.test', name: 'Owner 2', password: PW, roles: ['owner'] });
    const o2 = client(env.app); await o2.post(`${A}/auth/login`, { email: 'o2@inv.test', password: PW });
    assert.equal((await o2.post(`${A}/inventory/purchase-requests/${pr}/decide`, { decision: 'approve' })).data.status, 'approved');
    assert.equal((await o.post(`${A}/inventory/purchase-requests/${pr}/advance`, {})).data.status, 'ordered');
    const asset = (await o.post(`${A}/inventory/assets`, { tag: 'PC-1', name: 'Lab PC' })).data.id;
    assert.equal((await o.post(`${A}/inventory/assets/${asset}/maintenance`, { doneOn: '2026-12-01', note: 'Fan replaced', status: 'in_repair' })).status, 201);
    assert.equal((await o.get(`${A}/inventory/assets`)).data.assets[0].status, 'in_repair');
  });
});

describe('certificates and activities', () => {
  it('issues immutable certificates that anyone can verify by code without seeing the learner', async () => {
    const s = await school('cert'), o = s.o, l = await kid(s, 'Asha Rao');
    const c = (await o.post(`${A}/certificates`, { learnerId: l, kind: 'participation', detail: 'the inter-school quiz' })).data;
    assert.match(c.number, /^PART-/);
    assert.equal((await o.get(`${A}/certificates`)).data.certificates[0].body.includes('inter-school quiz'), true);
    await assert.rejects(env.db.query(`update certificates set body = 'x'`));
    const anon = client(env.app);
    const v = await anon.get(`${A}/verify-certificate/${c.code.toLowerCase()}`);
    assert.equal(v.data.valid, true); assert.ok(!JSON.stringify(v.data).includes('Asha'));
    assert.equal((await anon.get(`${A}/verify-certificate/NOPE`)).status, 404);
    const club = (await o.post(`${A}/activities/clubs`, { name: 'Chess', kind: 'club' })).data.id;
    await o.post(`${A}/activities/members`, { learnerId: l, clubId: club });
    await o.post(`${A}/activities/achievements`, { learnerId: l, clubId: club, title: 'District winner', achievedOn: '2026-11-20' });
    const prof = (await o.get(`${A}/activities/profile/${l}`)).data;
    assert.equal(prof.memberships.length, 1); assert.equal(prof.achievements[0].title, 'District winner');
  });
});
