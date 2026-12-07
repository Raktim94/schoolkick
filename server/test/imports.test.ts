import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { hashPassword } from '../src/auth.ts';
import { notifyConsentParents } from '../src/modules/learnerconsent.ts';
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

describe('student sign-ins from CSV, with parent consent', () => {
  it('creates accounts only for students old enough, asks a linked parent for the rest, and never lets a file lower the age', async () => {
    const o = await school('lacc');
    const lp = await o.post(`${A}/imports/preview?kind=learners`, 'name,external_id,class,guardian_name,guardian_email\nAdam Adult,L1,9A,Pa Adult,pa@lacc.test\nKid Young,L2,9A,Mum Young,mum@lacc.test\nNoDob Nina,L3,9A,Nina Mum,ninamum@lacc.test\nNoDob Noel,L4,9A,Noel Dad,noeldad@lacc.test\nLiar Leo,L5,9A,Leo Mum,leomum@lacc.test');
    await o.post(`${A}/imports/${lp.data.batchId}/apply`);
    const lid = async (ext: string) => (await env.db.query(`select l.id from learners l join tenants t on t.id = l.tenant_id where l.external_id = $1 and t.name = 'lacc'`, [ext])).rows[0].id as string;
    const tenant = (await env.db.query(`select id from tenants where name = 'lacc'`)).rows[0].id as string;
    for (const [ext, dob] of [['L1', '2005-03-04'], ['L2', '2018-06-01'], ['L5', '2018-01-01']] as const)
      await env.db.query('insert into learner_profiles (learner_id, tenant_id, dob) values ($1,$2,$3)', [await lid(ext), tenant, dob]);

    // the rule is applied per row, from what is recorded; a file cannot make a young student look old
    const cheat = await o.post(`${A}/imports/preview?kind=learner_accounts`, 'student_id,email,date_of_birth\nL5,leo@lacc.test,1990-01-01');
    assert.equal(cheat.data.canApply, false);
    assert.match(cheat.data.issues[0].message, /record says 2018-01-01/);
    const bad = await o.post(`${A}/imports/preview?kind=learner_accounts`, 'student_id,email,date_of_birth\nL1,adam@lacc.test,\nNOPE,x@lacc.test,\nL2,notanemail,');
    assert.equal(bad.data.canApply, false); assert.equal(bad.data.issues.length, 2);

    const csv = 'student_id,email,date_of_birth\nL1,adam@lacc.test,\nL2,kid@lacc.test,\nL3,nina@lacc.test,2000-02-02\nL4,noel@lacc.test,';
    const pv = await o.post(`${A}/imports/preview?kind=learner_accounts`, csv);
    assert.equal(pv.data.canApply, true);
    assert.deepEqual([pv.data.summary.newLearnerAccounts, pv.data.summary.consentRequests], [2, 2]);
    assert.deepEqual(pv.data.waiting.map((w: any) => w.studentId).sort(), ['L2', 'L4'], 'every row that waits is listed');
    assert.equal((await env.db.query(`select count(*)::int n from learner_accounts`)).rows[0].n, 0, 'previewing creates nothing');
    assert.equal((await o.post(`${A}/imports/${pv.data.batchId}/apply`)).status, 200);
    const accts = (await env.db.query(`select l.external_id e, a.consent_by from learner_accounts a join learners l on l.id = a.learner_id order by 1`)).rows;
    assert.deepEqual(accts.map((r) => r.e), ['L1', 'L3'], 'only old enough students got an account');
    assert.equal(accts[0].consent_by, null);
    assert.equal((await env.db.query(`select dob::text d from learner_profiles where learner_id = $1`, [await lid('L3')])).rows[0].d, '2000-02-02', 'a missing date of birth is filled from the file');
    assert.equal((await env.db.query(`select count(*)::int n from users where roles = '{learner}' and setup_pending`)).rows[0].n, 2);
    const reqs = (await env.db.query(`select l.external_id e from learner_account_requests r join learners l on l.id = r.learner_id where r.status = 'pending' order by 1`)).rows;
    assert.deepEqual(reqs.map((r) => r.e), ['L2', 'L4']);
    assert.match((await o.post(`${A}/imports/preview?kind=learner_accounts`, 'student_id,email\nL2,again@lacc.test')).data.issues[0].message, /already been asked/, 'no pile of repeat requests');

    // the parent finishes it from their own screen; only a linked parent can
    const parent = async (email: string) => { await env.db.query('update users set pw_hash = $2 where lower(email) = $1', [email, await hashPassword('parent password 123')]); const c = client(env.app); assert.equal((await c.post(`${A}/auth/login`, { email, password: 'parent password 123' })).status, 200); return c; };
    const mum = await parent('mum@lacc.test'), stranger = await parent('pa@lacc.test');
    const seen = (await mum.get(`${A}/learner-consents`)).data.requests;
    assert.equal(seen.length, 1); assert.equal(seen[0].learner, 'Kid Young'); assert.equal(seen[0].status, 'pending');
    assert.equal((await stranger.get(`${A}/learner-consents`)).data.requests.length, 0, 'other children’s requests stay hidden');
    assert.equal((await stranger.post(`${A}/learner-consents/${seen[0].id}/approve`)).status, 404);
    assert.equal((await o.post(`${A}/learner-consents/${seen[0].id}/approve`)).status, 403, 'staff cannot consent for a parent');
    const sent: string[] = []; (env.app.mailer as any).configured = true; (env.app.mailer as any).send = async (to: string) => { sent.push(to); };
    assert.equal((await mum.post(`${A}/learner-consents/${seen[0].id}/approve`)).status, 200);
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(sent, ['kid@lacc.test'], 'the student is emailed a link to choose a password');
    const made = (await env.db.query(`select a.consent_by, u.email from learner_accounts a join users u on u.id = a.user_id where a.learner_id = $1`, [await lid('L2')])).rows[0];
    assert.equal(made.email, 'kid@lacc.test'); assert.ok(made.consent_by, 'the parent’s consent is recorded');
    assert.equal((await mum.post(`${A}/learner-consents/${seen[0].id}/approve`)).status, 409, 'answered once');
    // declining creates nothing
    const dad = await parent('noeldad@lacc.test'), dr = (await dad.get(`${A}/learner-consents`)).data.requests[0];
    assert.equal((await dad.post(`${A}/learner-consents/${dr.id}/decline`)).status, 200);
    assert.equal((await env.db.query(`select count(*)::int n from learner_accounts a join learners l on l.id = a.learner_id where l.external_id = 'L4'`)).rows[0].n, 0);

    // undo: accounts that came from the file go; an answered request cannot be un-answered
    assert.equal((await o.post(`${A}/imports/${pv.data.batchId}/rollback`)).status, 409);
    const lone = await o.post(`${A}/imports/preview?kind=learner_accounts`, 'student_id,email,date_of_birth\nL5,leo@lacc.test,');
    assert.equal(lone.data.summary.consentRequests, 1);
    await o.post(`${A}/imports/${lone.data.batchId}/apply`);
    assert.equal((await o.post(`${A}/imports/${lone.data.batchId}/rollback`)).status, 200);
    assert.equal((await env.db.query(`select count(*)::int n from learner_account_requests where status = 'pending'`)).rows[0].n, 0);
  });

  it('emails each parent once about waiting requests (not once per child), reminds after 7 days, and shows staff what happened', async () => {
    const o = await school('lmail');
    const lp = await o.post(`${A}/imports/preview?kind=learners`, 'name,external_id,class,guardian_name,guardian_email\nSib One,M1,5A,Shared Mum,mum@lmail.test\nSib Two,M2,5A,Shared Mum,mum@lmail.test\nSolo Sam,M3,5A,Other Dad,dad@lmail.test\nOrphan Olu,M4,5A,,');
    await o.post(`${A}/imports/${lp.data.batchId}/apply`);
    const pv = await o.post(`${A}/imports/preview?kind=learner_accounts`, 'student_id,email,date_of_birth\nM1,m1@lmail.test,\nM2,m2@lmail.test,\nM3,m3@lmail.test,\nM4,m4@lmail.test,');
    assert.equal((await o.post(`${A}/imports/${pv.data.batchId}/apply`)).status, 200);
    const mails: { to: string; subject: string; text: string }[] = [];
    const mailer = { configured: true, send: async (to: string, subject: string, text: string) => { mails.push({ to, subject, text }); } };
    const t0 = new Date();
    assert.deepEqual(await notifyConsentParents(env.db, { configured: false, send: async () => {} }, 'https://s.test', t0), { parents: 0, failed: 0, noParent: 0 }, 'no mail server, nothing marked as sent');
    const r = await notifyConsentParents(env.db, mailer, 'https://s.test/', t0);
    assert.deepEqual(r, { parents: 2, failed: 0, noParent: 1 });
    assert.deepEqual(mails.map((m) => m.to).sort(), ['dad@lmail.test', 'mum@lmail.test'], 'one email per parent');
    const mum = mails.find((m) => m.to === 'mum@lmail.test')!;
    assert.match(mum.text, /Sib One and Sib Two/); assert.match(mum.text, /https:\/\/s\.test\/app\//); assert.doesNotMatch(mum.subject, /Reminder/);
    assert.equal((await notifyConsentParents(env.db, mailer, 'https://s.test', t0)).parents, 0, 'not sent twice');
    assert.equal(mails.length, 2);

    const view = (await o.get(`${A}/learner-consents`)).data.requests as any[];
    const by = (n: string) => view.find((x) => x.learner === n);
    assert.ok(by('Sib One').parentEmailedAt && !by('Sib One').notifyError);
    assert.match(by('Orphan Olu').notifyError, /No parent with an email/, 'staff can see who nobody could be told about');

    // a week later: one reminder, then no more
    const later = new Date(t0.getTime() + 8 * 86_400_000);
    assert.equal((await notifyConsentParents(env.db, mailer, 'https://s.test', later)).parents, 2);
    assert.equal(mails.length, 4); assert.match(mails[2].subject, /^Reminder: /);
    assert.equal((await notifyConsentParents(env.db, mailer, 'https://s.test', new Date(later.getTime() + 8 * 86_400_000))).parents, 0, 'only one reminder');
    assert.ok((await o.get(`${A}/learner-consents`)).data.requests.find((x: any) => x.learner === 'Solo Sam').parentRemindedAt);

    // an answered request is never chased; a failing mail server is recorded, not thrown
    await env.db.query(`update learner_account_requests set status = 'declined' where learner_id = (select id from learners where external_id = 'M3')`);
    await env.db.query(`update learner_account_requests set parent_emailed_at = null, parent_reminded_at = null, notify_error = null`);
    const failing = { configured: true, send: async () => { throw new Error('smtp down'); } };
    const f = await notifyConsentParents(env.db, failing, 'https://s.test', t0);
    assert.equal(f.failed, 1, 'only the one parent still waiting (M3 was answered, M4 has no parent)');
    assert.match((await o.get(`${A}/learner-consents`)).data.requests.find((x: any) => x.learner === 'Sib One').notifyError, /smtp down/);
  });

  it('needs its own API scope, and the website API reports who is waiting for a parent', async () => {
    const o = await school('lacc2');
    await o.post(`${A}/imports/${(await o.post(`${A}/imports/preview?kind=learners`, 'name,external_id,class,guardian_email\nOld Olly,M1,9A,olly@lacc2.test\nYoung Yara,M2,9A,yara@lacc2.test')).data.batchId}/apply`);
    const tenant = (await env.db.query(`select id from tenants where name = 'lacc2'`)).rows[0].id as string;
    await env.db.query(`insert into learner_profiles (learner_id, tenant_id, dob) select id, $1, '2004-01-01' from learners where external_id = 'M1' and tenant_id = $1`, [tenant]);
    const key = async (scopes: string[]) => (await o.post(`${A}/api-keys`, { name: scopes.join('-').slice(0, 60), scopes })).data.secret as string;
    const post = async (k: string, path: string, body: unknown) => { const r = await env.app.request(`http://localhost${A}${path}`, { method: 'POST', headers: { authorization: `Bearer ${k}`, host: 'localhost', 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, data: await r.json() as any }; };
    const rows = { rows: [{ studentId: 'M1', email: 'olly@school.test' }, { studentId: 'M2', email: 'yara@school.test' }] };
    assert.equal((await post(await key(['people:write', 'imports:write']), '/public/learner-accounts', rows)).status, 403, 'people:write is not enough');
    assert.equal((await post(await key(['people:write', 'imports:write']), '/public/imports?kind=learner_accounts', rows)).status, 403, 'the CSV route needs the same scope');
    const k = await key(['learner-accounts:write']);
    const dry = await post(k, '/public/learner-accounts?dryRun=1', rows);
    assert.equal(dry.status, 201); assert.equal(dry.data.dryRun, true); assert.deepEqual(dry.data.waiting.map((w: any) => w.studentId), ['M2']);
    const real = await post(k, '/public/learner-accounts', rows);
    assert.equal(real.status, 201); assert.equal(real.data.newAccounts.length, 1); assert.equal(real.data.summary.consentRequests, 1);
    const kinds = ((await (await env.app.request('http://localhost/mcp', { method: 'POST', headers: { authorization: `Bearer ${k}`, host: 'localhost', 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })).json()) as any).result.tools.map((t: any) => t.name);
    assert.ok(kinds.includes('add_student_sign_ins'));
  });
});

