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
  it('enrols students, links parents and assigns teachers from plain CSV, then undoes it', async () => {
    const o = await school('imp4');
    const cls = (n: string) => env.db.query(`select count(*)::int n from classes where name = $1`, [n]).then((r) => r.rows[0].n);
    const st = await o.post(`${A}/imports/preview?kind=staff`, 'name,email,role,classes\nMr Rao,rao@imp4.test,teacher,5A;5B\nMs Lee,lee@imp4.test,finance,');
    assert.equal(st.data.summary.newClasses, 2);
    const apS = await o.post(`${A}/imports/${st.data.batchId}/apply`);
    assert.equal(apS.data.newAccounts, 2);
    assert.equal(apS.data.invited, 0, 'no mail server, no invites');
    assert.equal((await env.db.query(`select count(*)::int n from class_teachers ct join classes c on c.id = ct.class_id where c.name in ('5A','5B')`)).rows[0].n, 2);

    const badTeacher = await o.post(`${A}/imports/preview?kind=staff`, 'name,email,role,classes\nMs Fin,fin@imp4.test,finance,5A');
    assert.ok(badTeacher.data.issues.some((i: any) => i.field === 'classes'));

    const ln = await o.post(`${A}/imports/preview?kind=learners`, 'name,external_id,class,guardian_name,guardian_email\nAsha Rao,P1,5A,Meera Rao,meera@imp4.test\nBen Roy,P2,5A;5C,,meera@imp4.test;dad@imp4.test\nCara Das,P3,,,');
    assert.equal(ln.data.canApply, true);
    assert.deepEqual(ln.data.summary, { newClasses: 1, newGuardians: 2, links: 3, enrolments: 3 });
    const ap = await o.post(`${A}/imports/${ln.data.batchId}/apply`);
    assert.equal(ap.data.newAccounts, 2);
    const q = async (sql: string) => (await env.db.query(sql)).rows[0].n;
    assert.equal(await q(`select count(*)::int n from guardianships g join learners l on l.id = g.learner_id where l.external_id in ('P1','P2')`), 3);
    assert.equal(await q(`select count(*)::int n from enrollments e join classes c on c.id = e.class_id where c.name = '5A'`), 2);
    assert.equal(await cls('5C'), 1, 'a missing class is created');
    assert.equal(await q(`select count(*)::int n from users where email = 'dad@imp4.test' and 'guardian' = any(roles)`), 1);
    assert.equal(await q(`select count(*)::int n from users where email = 'meera@imp4.test' and name = 'Meera Rao'`), 1);

    // links and enrolments for students that already exist
    const lk = await o.post(`${A}/imports/preview?kind=links`, 'student_id,guardian_email,guardian_name\nP3,meera@imp4.test,\nP3,gran@imp4.test,Granny Das\nP9,x@imp4.test,');
    assert.equal(lk.data.issues.length, 1, JSON.stringify(lk.data.issues));
    assert.equal(lk.data.issues[0].field, 'student_id');
    const lk2 = await o.post(`${A}/imports/preview?kind=links`, 'student_id,guardian_email,guardian_name\nP3,meera@imp4.test,\nP3,gran@imp4.test,Granny Das');
    assert.equal((await o.post(`${A}/imports/${lk2.data.batchId}/apply`)).data.newAccounts, 1);
    const en = await o.post(`${A}/imports/preview?kind=enrolments`, 'student_id,class\nP3,5A\nP1,5A');
    await o.post(`${A}/imports/${en.data.batchId}/apply`);
    assert.equal(await q(`select count(*)::int n from enrollments e join learners l on l.id = e.learner_id where l.external_id = 'P3'`), 1, 'P1 was already in 5A, so only P3 is new');
    assert.equal((await o.post(`${A}/imports/${en.data.batchId}/rollback`)).data.removed, 1);
    assert.equal(await q(`select count(*)::int n from enrollments e join learners l on l.id = e.learner_id where l.external_id = 'P3'`), 0);
    assert.equal((await o.post(`${A}/imports/${lk2.data.batchId}/rollback`)).data.removed, 3, 'two links and one new account');

    // a staff email cannot be used as a parent
    const clash = await o.post(`${A}/imports/preview?kind=learners`, 'name,guardian_email\nZed Zee,rao@imp4.test');
    assert.ok(clash.data.issues[0].message.includes('staff account'));
    // whole import undone: learners, parents, classes it created
    assert.equal((await o.post(`${A}/imports/${ln.data.batchId}/rollback`)).status, 200);
    assert.equal(await cls('5C'), 0);
    assert.equal(await q(`select count(*)::int n from learners where external_id in ('P1','P2','P3')`), 0);
  });
});

describe('setup guide', () => {
  it('reports what is missing and invites only accounts that have not chosen a password', async () => {
    const o = await school('setup1');
    const empty = (await o.get(`${A}/setup/status`)).data;
    assert.deepEqual(empty.steps.map((s: any) => s.done), [false, false, false, false, false]);
    await o.post(`${A}/imports/${(await o.post(`${A}/imports/preview?kind=staff`, 'name,email,role,classes\nMr Rao,rao@setup1.test,teacher,4A')).data.batchId}/apply`);
    const lp = await o.post(`${A}/imports/preview?kind=learners`, 'name,external_id,class,guardian_email\nAsha,Z1,4A,mom@setup1.test\nBen,Z2,,');
    await o.post(`${A}/imports/${lp.data.batchId}/apply`);
    const s = (await o.get(`${A}/setup/status`)).data;
    assert.equal(s.counts.learnersWithoutClass, 1); assert.equal(s.counts.learnersWithoutParent, 1); assert.equal(s.counts.pending, 2);
    assert.deepEqual(s.steps.map((x: any) => x.done), [true, true, false, false, false]);
    assert.equal(s.mailConfigured, false);
    const sent: string[] = [];
    (env.app.mailer as any).configured = true; (env.app.mailer as any).send = async (to: string) => { sent.push(to); };
    const inv = (await o.post(`${A}/setup/invite`)).data;
    assert.equal(inv.invited, 2);
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(sent.sort(), ['mom@setup1.test', 'rao@setup1.test']);
    const tok = (await env.db.query(`select count(*)::int n from password_resets r join users u on u.id = r.user_id where u.email = 'mom@setup1.test'`)).rows[0].n;
    assert.equal(tok, 1);
    await env.db.query(`update users set setup_pending = false where email = 'mom@setup1.test'`);
    assert.equal((await o.get(`${A}/setup/status`)).data.counts.pending, 1);
  });
});

describe('invitation tracking', () => {
  it('shows who was invited, resends one, reports a failed mail and prints single-use links for schools without email', async () => {
    const o = await school('inv1');
    await o.post(`${A}/imports/${(await o.post(`${A}/imports/preview?kind=staff`, 'name,email,role,classes\nMs Sen,sen@inv1.test,teacher,4A\nMr Das,das@inv1.test,teacher,4A')).data.batchId}/apply`);
    const m = env.app.mailer as any, sent: string[] = [];
    m.configured = true; m.send = async (to: string) => { if (to.startsWith('das')) throw new Error('mailbox full'); sent.push(to); };
    const before = (await o.get(`${A}/setup/invitations`)).data.people;
    assert.deepEqual(before.map((p: any) => p.status), ['not_sent', 'not_sent']);
    await o.post(`${A}/setup/invite`); await new Promise((r) => setTimeout(r, 300));
    const after = (await o.get(`${A}/setup/invitations`)).data.people as any[];
    const sen = after.find((p) => p.email === 'sen@inv1.test'), das = after.find((p) => p.email === 'das@inv1.test');
    assert.equal(sen.status, 'sent'); assert.ok(sen.expiresAt && new Date(sen.expiresAt).getTime() > Date.now() + 6 * 86400_000, 'the link runs for 7 days');
    assert.equal(das.status, 'failed'); assert.match(das.error, /mailbox full/);
    // resend: refused in the first minute, works after, and reports the mail server's refusal instead of hiding it
    assert.equal((await o.post(`${A}/setup/invite/${sen.id}`)).status, 429);
    await env.db.query(`update users set invited_at = now() - interval '2 minutes'`);
    assert.equal((await o.post(`${A}/setup/invite/${sen.id}`)).status, 200);
    assert.equal(sent.filter((t) => t.startsWith('sen')).length, 2);
    assert.equal((await o.post(`${A}/setup/invite/${das.id}`)).status, 503);
    assert.equal((await o.post(`${A}/setup/invite/${'0'.repeat(8)}-0000-4000-8000-000000000000`)).status, 404);
    // the printable sheet works with no mail server and each link is a real reset link
    m.configured = false;
    assert.equal((await o.post(`${A}/setup/invite/${das.id}`)).status, 409);
    const sheet = (await o.post(`${A}/setup/sheet`, { ids: [das.id] })).data;
    assert.equal(sheet.people.length, 1); assert.match(sheet.people[0].link, /\/app\/\?reset=[\w-]{20,}$/);
    const token = sheet.people[0].link.split('reset=')[1];
    const set = await client(env.app).post(`${A}/auth/password/reset`, { token, password: 'a brand new passphrase' });
    assert.equal(set.status, 200);
    assert.equal((await client(env.app).post(`${A}/auth/password/reset`, { token, password: 'another passphrase here' })).status === 200, false, 'a sheet link works once');
    assert.equal(((await o.get(`${A}/setup/invitations`)).data.people as any[]).some((p) => p.id === das.id), false, 'once they chose a password they leave the list');
  });
});
