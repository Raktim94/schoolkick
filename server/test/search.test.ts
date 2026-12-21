import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

type Hit = { id: string; title: string; matched: string; to: string };
type Res = { groups: { type: string; items: Hit[] }[] };
const find = async (c: ReturnType<typeof client>, q: string) => (await c.get(`/api/v1/search?q=${encodeURIComponent(q)}`)).data as Res;
const items = (r: Res, type: string) => r.groups.find((g) => g.type === type)?.items ?? [];

describe('search over records', () => {
  it('finds learners, staff and invoices by name, number and phone, only what each role may see, and never across schools', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Search School', name: 'Owner Person', email: 'o@s.test', password: PW, timezone: 'Asia/Kolkata' });
    const mk = async (mail: string, roles: string[], name = 'Person ' + mail) => { await o.post('/api/v1/users', { email: mail, name, password: PW, roles }); const c = client(env.app); await c.post('/api/v1/auth/login', { email: mail, password: PW }); return c; };
    const reg = await mk('r@s.test', ['registrar']), fin = await mk('f@s.test', ['finance']), teacher = await mk('t@s.test', ['teacher'], 'Tara Teacher'), other = await mk('t2@s.test', ['teacher'], 'Tej Teacher');
    const mum = await mk('g@s.test', ['guardian']), stranger = await mk('s@s.test', ['guardian']);
    const users = (await o.get('/api/v1/users')).data.users as { id: string; email: string }[]; const uid = (m: string) => users.find((u) => u.email === m)!.id;
    const c1 = (await o.post('/api/v1/classes', { name: '5A' })).data.id, c2 = (await o.post('/api/v1/classes', { name: '9Z' })).data.id;
    await o.post(`/api/v1/classes/${c1}/teachers`, { userId: uid('t@s.test') }); await o.post(`/api/v1/classes/${c2}/teachers`, { userId: uid('t2@s.test') });
    const asha = (await o.post('/api/v1/learners', { name: 'Asha Rao', externalId: 'ADM-2026-001' })).data.id, zed = (await o.post('/api/v1/learners', { name: 'Zed Khan', externalId: 'ADM-2026-002' })).data.id;
    await o.post(`/api/v1/classes/${c1}/enrollments`, { learnerId: asha }); await o.post(`/api/v1/classes/${c2}/enrollments`, { learnerId: zed });
    await o.post(`/api/v1/learners/${asha}/guardians`, { email: 'g@s.test' });
    await o.post(`/api/v1/learners/${asha}/emergency-contacts`, { name: 'Uncle Rao', relationship: 'uncle', phone: '+91 98765-43210', retainUntil: '2999-01-01' });
    await o.put(`/api/v1/staff/${uid('t@s.test')}/profile`, { employeeNo: 'EMP-0042', phone: '(022) 5550-1234' });
    const inv = (await o.post('/api/v1/fees/invoices', { learnerId: asha, description: 'Term fee', kind: 'tuition', amountMinor: 5000, dueDate: '2999-01-01' })).data;
    await o.post('/api/v1/fees/invoices', { learnerId: zed, description: 'Term fee', kind: 'tuition', amountMinor: 7000, dueDate: '2999-01-01' });
    const number = ((await o.get('/api/v1/fees/invoices')).data.invoices as { id: string; number: string; learner: string }[]).find((i) => i.id === inv.id)!.number;

    // owner: name fragment, admission number, phone in any format, staff by employee number, invoice by number
    assert.deepEqual(items(await find(o, 'sha ra'), 'learner').map((h) => h.id), [asha], 'a fragment of the name');
    const byAdm = items(await find(o, 'adm-2026-001'), 'learner'); assert.equal(byAdm[0]!.id, asha); assert.match(byAdm[0]!.matched, /admission/i); assert.equal(byAdm[0]!.to, `/learners/${asha}`);
    const byPhone = items(await find(o, '98765 43210'), 'learner'); assert.equal(byPhone[0]!.id, asha, 'the phone is matched on digits only');
    assert.match(byPhone[0]!.matched, /phone/i); assert.ok(!JSON.stringify(byPhone).includes('43210'), 'the number itself is never echoed back');
    assert.deepEqual(items(await find(o, '5550 1234'), 'staff').map((h) => h.title), ['Tara Teacher'], 'staff by phone digits');
    assert.deepEqual(items(await find(o, 'emp-0042'), 'staff').map((h) => h.title), ['Tara Teacher']);
    assert.deepEqual(items(await find(o, number.toLowerCase().replace('-', ' ')), 'invoice').map((h) => h.id), [inv.id], 'an invoice number typed loosely');
    assert.equal(items(await find(o, number), 'invoice')[0]!.to, '/fees');

    // wildcards are plain characters, and a one-letter query is not a search
    assert.deepEqual((await find(o, '%%')).groups.flatMap((g) => g.items), [], 'a percent sign is not a wildcard');
    assert.deepEqual((await find(o, 'A_ha')).groups.flatMap((g) => g.items), [], 'an underscore is not a wildcard');
    assert.deepEqual((await find(o, '\\')).groups.flatMap((g) => g.items), []);
    assert.deepEqual((await find(o, 'a')).groups.flatMap((g) => g.items), [], 'too short');

    // roles
    assert.deepEqual(items(await find(reg, 'rao'), 'learner').map((h) => h.id), [asha]); assert.ok(items(await find(reg, 'tara'), 'staff').length === 1, 'the registrar can find staff');
    const tr = await find(teacher, 'asha'); assert.deepEqual(items(tr, 'learner').map((h) => h.id), [asha], 'a teacher finds the learners of their own class');
    assert.deepEqual((await find(teacher, 'zed')).groups.flatMap((g) => g.items), [], 'but not another class’s learner');
    assert.deepEqual((await find(teacher, '98765')).groups.flatMap((g) => g.items), [], 'nor a guardian’s or contact’s phone');
    assert.deepEqual((await find(teacher, 'tara')).groups.flatMap((g) => g.items), [], 'a teacher does not search staff');
    assert.deepEqual((await find(teacher, 'inv')).groups.flatMap((g) => g.items), [], 'nor invoices');
    assert.deepEqual(items(await find(other, 'zed'), 'learner').map((h) => h.id), [zed]);
    const fr = await find(fin, 'rao'); assert.deepEqual(items(fr, 'learner').map((h) => h.id), [asha]); assert.equal(items(await find(fin, number), 'invoice').length, 1);
    assert.deepEqual((await find(fin, 'tara')).groups.flatMap((g) => g.items), [], 'finance does not search staff');
    assert.deepEqual((await find(fin, '98765')).groups.flatMap((g) => g.items), [], 'finance cannot match a phone number');
    const gr = await find(mum, 'a'); assert.deepEqual(gr.groups.flatMap((g) => g.items), []);
    assert.deepEqual(items(await find(mum, 'asha'), 'learner').map((h) => h.id), [asha], 'a parent finds their own child');
    assert.deepEqual((await find(mum, 'zed')).groups.flatMap((g) => g.items), [], 'and nobody else’s');
    assert.deepEqual(items(await find(mum, number), 'invoice').map((h) => h.id), [inv.id]);
    assert.deepEqual((await find(stranger, 'asha')).groups.flatMap((g) => g.items), [], 'a parent not linked to the child finds nothing');
    assert.equal((await client(env.app).get('/api/v1/search?q=asha')).status, 401);

    // another school sees none of it
    const o2 = client(env.app);
    await o2.post('/api/v1/tenants', { institution: 'Other Search School', name: 'Other Owner', email: 'o@s2.test', password: PW, timezone: 'Asia/Kolkata' });
    await o2.post('/api/v1/learners', { name: 'Asha Elsewhere', externalId: 'X-1' });
    assert.deepEqual(items(await find(o2, 'asha'), 'learner').map((h) => h.title), ['Asha Elsewhere'], 'only its own Asha');
    assert.deepEqual((await find(o2, 'ADM-2026-001')).groups.flatMap((g) => g.items), []);
    assert.deepEqual((await find(o2, '98765 43210')).groups.flatMap((g) => g.items), []);
  });

  it('is audited only when a phone number was matched', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Audit Search', name: 'Owner Person', email: 'o@sa.test', password: PW, timezone: 'Asia/Kolkata' });
    const kid = (await o.post('/api/v1/learners', { name: 'Gone Child', externalId: 'G-1' })).data.id;
    await o.post(`/api/v1/learners/${kid}/emergency-contacts`, { name: 'Uncle', relationship: 'uncle', phone: '99887 76655', retainUntil: '2999-01-01' });
    assert.equal(items(await find(o, 'gone'), 'learner').length, 1);
    const before = Number((await env.db.query(`select count(*)::int n from audit_events where action = 'search.phone'`)).rows[0].n);
    await find(o, 'gone');
    assert.equal(Number((await env.db.query(`select count(*)::int n from audit_events where action = 'search.phone'`)).rows[0].n), before, 'a name search is not a contact-details view');
    await find(o, '99887 76655');
    assert.equal(Number((await env.db.query(`select count(*)::int n from audit_events where action = 'search.phone'`)).rows[0].n), before + 1, 'a phone search that matched is recorded');
    const row = (await env.db.query(`select meta::text m from audit_events where action = 'search.phone' order by id desc limit 1`)).rows[0].m;
    assert.ok(!row.includes('99887'), 'the audit entry does not contain the number');
  });
});
