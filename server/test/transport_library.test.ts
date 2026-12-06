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
  return o;
}
const learnerWithGuardian = async (o: ReturnType<typeof client>, n: string, email: string) => {
  const id = (await o.post(`${A}/learners`, { name: n, externalId: n })).data.id;
  const g = await o.post(`${A}/users`, { email, name: 'Parent ' + n, password: PW, roles: ['guardian'] });
  const tid = (await env.db.query('select tenant_id from users where email = $1', [email])).rows[0].tenant_id;
  await env.db.query('insert into guardianships (tenant_id, user_id, learner_id) values ($1,$2,$3)', [tid, g.data.id ?? (await env.db.query('select id from users where email = $1', [email])).rows[0].id, id]);
  return id as string;
};

describe('transport', () => {
  it('assigns riders, respects seats, notifies only affected families, and flags expiring documents', async () => {
    const o = await school('bus');
    const r1 = (await o.post(`${A}/transport/routes`, { name: 'North', morningTime: '07:15' })).data.id;
    const r2 = (await o.post(`${A}/transport/routes`, { name: 'South' })).data.id;
    assert.equal((await o.post(`${A}/transport/routes`, { name: 'North' })).status, 400);
    const stop = (await o.post(`${A}/transport/stops`, { routeId: r1, name: 'Park gate', seq: 1, pickupTime: '07:20' })).data.id;
    assert.equal((await o.post(`${A}/transport/stops`, { routeId: r1, name: 'Dup', seq: 1 })).status, 400);
    const v = (await o.post(`${A}/transport/vehicles`, { regNo: 'KA01AB1234', capacity: 1, routeId: r1 })).data.id;
    const a = await learnerWithGuardian(o, 'Asha', 'pa@bus.test'), b = await learnerWithGuardian(o, 'Ben', 'pb@bus.test'), c = await learnerWithGuardian(o, 'Cy', 'pc@bus.test');
    assert.equal((await o.post(`${A}/transport/assignments`, { learnerId: a, routeId: r1, stopId: stop })).status, 201);
    assert.equal((await o.post(`${A}/transport/assignments`, { learnerId: b, routeId: r1 })).status, 409, 'bus is full');
    assert.equal((await o.post(`${A}/transport/assignments`, { learnerId: c, routeId: r2 })).status, 201);
    const ch = await o.post(`${A}/transport/routes/${r1}/change`, { morningTime: '07:00' });
    assert.equal(ch.data.notified, 1, 'only the family on the changed route');
    assert.equal((await env.db.query(`select count(*)::int n from notifications where template = 'transport_change'`)).rows[0].n, 1);
    const fee = await o.post(`${A}/transport/routes/${r1}/fees`, { amountMinor: 120000, description: 'Bus fee Term 1', dueDate: '2027-01-10' });
    assert.equal(fee.data.created, 1);
    assert.equal((await o.post(`${A}/transport/routes/${r1}/fees`, { amountMinor: 120000, description: 'Bus fee Term 1', dueDate: '2027-01-10' })).data.created, 0, 'a repeat does not bill twice');
    await o.post(`${A}/transport/vehicle-documents`, { vehicleId: v, kind: 'insurance', expiresOn: '2020-01-01' });
    await o.post(`${A}/transport/drivers`, { name: 'Ravi', licenceExpiresOn: '2099-01-01' });
    const exp = (await o.get(`${A}/transport/expiring`)).data.items;
    assert.equal(exp.length, 1); assert.equal(exp[0].subject, 'KA01AB1234');
    assert.equal((await o.post(`${A}/transport/boarding`, { direction: 'morning', marks: [{ learnerId: a, boarded: true }, { learnerId: b, boarded: true }] })).data.saved, 1, 'only riders can be marked');
  });
});

describe('library', () => {
  it('never issues a copy twice, raises a fine invoice for late returns, and keeps schools apart', async () => {
    const o = await school('lib');
    await o.put(`${A}/library/settings`, { finePerDayMinor: 500, loanDays: 7 });
    const book = (await o.post(`${A}/library/books`, { title: 'Wings of Fire', author: 'Kalam', isbn: '9788173711466', barcodes: ['B1', 'B2'] })).data;
    assert.equal(book.copies, 2);
    assert.equal((await o.post(`${A}/library/copies`, { bookId: book.id, barcode: 'B1' })).status, 400);
    const l = (await o.post(`${A}/learners`, { name: 'Asha', externalId: 'A' })).data.id;
    assert.equal((await o.post(`${A}/library/issue`, { barcode: 'B1', learnerId: l })).status, 201);
    assert.equal((await o.post(`${A}/library/issue`, { barcode: 'B1', learnerId: l })).status, 409);
    assert.equal((await o.get(`${A}/library/books?q=wings`)).data.books[0].available, 1);
    await env.db.query(`update library_loans set due_on = due_on - 17, issued_on = issued_on - 24 where returned_on is null and tenant_id = (select tenant_id from users where email = 'o@lib.test')`);
    assert.equal((await o.get(`${A}/library/loans?overdue=1`)).data.loans.length, 1);
    const ret = await o.post(`${A}/library/return`, { barcode: 'B1' });
    assert.equal(ret.data.lateDays, 10); assert.equal(ret.data.fineMinor, 5000); assert.ok(ret.data.invoiceId);
    assert.equal((await env.db.query('select amount_minor::int a from invoices where id = $1', [ret.data.invoiceId])).rows[0].a, 5000);
    assert.equal((await o.post(`${A}/library/return`, { barcode: 'B1' })).status, 404);
    assert.equal((await o.post(`${A}/library/issue`, { barcode: 'B1', learnerId: l })).status, 201, 'returned copy can go out again');
    const other = await school('lib2');
    assert.equal((await other.post(`${A}/library/issue`, { barcode: 'B2', learnerId: l })).status, 404);
  });
});
