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

describe('import centre', () => {
  it('previews with every issue, applies all-or-nothing, and rolls back only while untouched', async () => {
    const o = await school('imp');
    const bad = await o.post(`${A}/imports/preview?kind=learners`, 'name,external_id\nAsha,S1\nB,S1\nChitra,S3');
    assert.equal(bad.data.canApply, false);
    assert.ok(bad.data.issues.some((i: any) => i.field === 'name') && bad.data.issues.some((i: any) => i.message.includes('twice')));
    assert.equal((await o.post(`${A}/imports/${bad.data.batchId}/apply`)).status, 409);
    assert.equal((await env.db.query(`select count(*)::int n from learners where name = 'Asha'`)).rows[0].n, 0, 'nothing created from a file with problems');

    const ok = await o.post(`${A}/imports/preview?kind=learners`, 'name,external_id\nAsha Rao,S1\nBen Roy,S2');
    assert.equal(ok.data.canApply, true);
    assert.equal((await o.post(`${A}/imports/${ok.data.batchId}/apply`)).data.created, 2);
    assert.equal((await o.post(`${A}/imports/${ok.data.batchId}/apply`)).status, 404, 'a batch applies once');
    const dup = await o.post(`${A}/imports/preview?kind=learners`, 'name,external_id\nAsha Again,S1');
    assert.ok(dup.data.issues[0].message.includes('already exists'));

    const fees = await o.post(`${A}/imports/preview?kind=fees`, 'external_id,kind,description,amount_minor,due_date\nS1,tuition,Term 1,500000,2027-01-10\nS9,tuition,x,100,2027-01-10');
    assert.equal(fees.data.issues.length, 1);
    const fok = await o.post(`${A}/imports/preview?kind=fees`, 'external_id,description,amount_minor,due_date\nS1,Term 1,500000,2027-01-10\nS2,Term 1,500000,2027-01-10');
    await o.post(`${A}/imports/${fok.data.batchId}/apply`);
    assert.equal((await env.db.query(`select count(*)::int n from invoices where description = 'Term 1'`)).rows[0].n, 2);
    assert.equal((await o.post(`${A}/imports/${fok.data.batchId}/rollback`)).data.removed, 2);
    assert.equal((await env.db.query(`select count(*)::int n from invoice_voids v join invoices i on i.id = v.invoice_id where i.description = 'Term 1'`)).rows[0].n, 2, 'voided, never deleted');

    const fok2 = await o.post(`${A}/imports/preview?kind=fees`, 'external_id,description,amount_minor,due_date\nS1,Term 2,100,2027-02-10');
    await o.post(`${A}/imports/${fok2.data.batchId}/apply`);
    assert.equal((await o.post(`${A}/imports/${ok.data.batchId}/rollback`)).status, 409, 'learners with a live invoice cannot be removed');
    assert.equal((await o.post(`${A}/imports/${fok2.data.batchId}/rollback`)).data.removed, 1);
    const lb = (await o.get(`${A}/imports`)).data.batches;
    assert.equal(lb.filter((b: any) => b.status === 'rolled_back').length, 2);
    const kids = await o.post(`${A}/imports/preview?kind=learners`, 'name\nZed Zee\nYan Yu');
    await o.post(`${A}/imports/${kids.data.batchId}/apply`);
    assert.equal((await o.post(`${A}/imports/${kids.data.batchId}/rollback`)).data.removed, 2);
    assert.equal((await env.db.query(`select count(*)::int n from learners where name in ('Zed Zee','Yan Yu')`)).rows[0].n, 0);
  });
  it('imports staff and guardians, keeps schools apart, and limits who may import staff and fees', async () => {
    const o = await school('imp2'), other = await school('imp3');
    const st = await o.post(`${A}/imports/preview?kind=staff`, 'name,email,role,employee_no\nMr Rao,rao@imp2.test,teacher,E1\nMs Lee,lee@imp2.test,finance,E2');
    assert.equal((await o.post(`${A}/imports/${st.data.batchId}/apply`)).data.created, 2);
    assert.equal((await env.db.query(`select count(*)::int n from staff_profiles where employee_no in ('E1','E2')`)).rows[0].n, 2);
    assert.equal((await o.post(`${A}/imports/preview?kind=staff`, 'name,email\nX Y,rao@imp2.test')).data.issues.length, 1);
    assert.equal((await other.get(`${A}/imports/${st.data.batchId}`)).status, 404);
    await o.post(`${A}/users`, { email: 'reg@imp2.test', name: 'Registrar', password: PW, roles: ['registrar'] });
    const r = client(env.app); await r.post(`${A}/auth/login`, { email: 'reg@imp2.test', password: PW });
    assert.equal((await r.post(`${A}/imports/preview?kind=staff`, 'name,email\nA B,ab@imp2.test')).status, 403);
    assert.equal((await r.post(`${A}/imports/preview?kind=guardians`, 'name,email\nAnu Rao,anu@imp2.test')).status, 201);
    const gb = (await r.get(`${A}/imports`)).data.batches[0].id;
    assert.equal((await r.post(`${A}/imports/${gb}/apply`)).data.created, 1);
    assert.equal((await r.post(`${A}/imports/${gb}/rollback`)).data.removed, 1);
  });
});
