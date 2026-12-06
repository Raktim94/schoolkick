import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });
const A = '/api/v1';

async function uni(name: string) {
  const o = client(env.app);
  await o.post(`${A}/tenants`, { institution: name, name: 'Owner', email: `o@${name}.test`, password: PW, timezone: 'Asia/Kolkata' });
  const yr = (await o.post(`${A}/academic/years`, { name: 'Y1', startsOn: '2026-01-01', endsOn: '2026-12-31' })).data.id;
  const term = (await o.post(`${A}/academic/years/${yr}/terms`, { name: 'Sem 1', startsOn: '2026-01-01', endsOn: '2026-06-30' })).data.id;
  const prog = (await o.post(`${A}/college/programmes`, { name: 'BSc', durationTerms: 6, creditsRequired: 10, maxCreditsPerTerm: 12 })).data.id;
  return { o, term, prog };
}

describe('faculty workload', () => {
  it('warns when allocation or supervision pushes a teacher over the configured limits', async () => {
    const u = await uni('fac'), o = u.o;
    const t = (await o.post(`${A}/users`, { email: 't@fac.test', name: 'Prof Rao', password: PW, roles: ['teacher'] })).data.id;
    await o.put(`${A}/faculty/limits`, { maxHours: 10, maxSupervisions: 1 });
    const mk = async (code: string) => {
      const c = (await o.post(`${A}/college/courses`, { code, title: code, credits: 3, programmeId: u.prog, kind: 'core' })).data.id;
      return (await o.post(`${A}/college/sections`, { courseId: c, termId: u.term, capacity: 30 })).data.id as string;
    };
    const [s1, s2] = [await mk('PH101'), await mk('PH102')];
    await o.put(`${A}/faculty/sections/${s1}/hours`, { contactHours: 6 }); await o.put(`${A}/faculty/sections/${s2}/hours`, { contactHours: 6 });
    assert.equal((await o.post(`${A}/faculty/allocate`, { sectionId: s1, teacherId: t })).data.warning, null);
    const second = await o.post(`${A}/faculty/allocate`, { sectionId: s2, teacherId: t });
    assert.equal(second.data.hours, 12); assert.match(second.data.warning, /Over the 10 hour limit by 2/);
    const w = (await o.get(`${A}/faculty/workload?termId=${u.term}`)).data.teachers[0];
    assert.equal(w.overHours, true); assert.equal(w.sections, 2);
    const l1 = (await o.post(`${A}/learners`, { name: 'Uma', externalId: 'U1' })).data.id, l2 = (await o.post(`${A}/learners`, { name: 'Vik', externalId: 'U2' })).data.id;
    assert.equal((await o.post(`${A}/faculty/supervisions`, { supervisorId: t, learnerId: l1, kind: 'thesis', title: 'Dark matter', startedOn: '2026-02-01' })).data.warning, null);
    assert.match((await o.post(`${A}/faculty/supervisions`, { supervisorId: t, learnerId: l2, kind: 'project', title: 'Optics lab', startedOn: '2026-02-01' })).data.warning, /More than 1 supervisions/);
    const tc = client(env.app); await tc.post(`${A}/auth/login`, { email: 't@fac.test', password: PW });
    assert.equal((await tc.get(`${A}/faculty/my-workload?termId=${u.term}`)).data.hours, 12);
    assert.equal((await tc.get(`${A}/faculty/supervisions`)).data.supervisions.length, 2);
    assert.equal((await tc.get(`${A}/faculty/workload?termId=${u.term}`)).status, 403);
    const m = (await o.post(`${A}/faculty/minutes`, { title: 'Dept meeting', heldOn: '2026-03-01', minutes: 'Agreed the lab schedule.' })).data.id;
    await assert.rejects(env.db.query(`update meeting_minutes set minutes = 'x' where id = $1`, [m]), /append-only/);
  });
});

describe('placements', () => {
  it('shares learners with companies only with consent, checks eligibility, and pays scholarships into the fee account', async () => {
    const u = await uni('plc'), o = u.o;
    const c = (await o.post(`${A}/college/courses`, { code: 'CS1', title: 'Programming', credits: 4, programmeId: u.prog, kind: 'core' })).data.id;
    const sec = (await o.post(`${A}/college/sections`, { courseId: c, termId: u.term, capacity: 30 })).data.id;
    const a = (await o.post(`${A}/learners`, { name: 'Asha', externalId: 'A' })).data.id, b = (await o.post(`${A}/learners`, { name: 'Ben', externalId: 'B' })).data.id;
    for (const l of [a, b]) { await o.post(`${A}/learners/${l}/programme`, { programmeId: u.prog }); await o.post(`${A}/college/sections/${sec}/register`, { learnerId: l }); }
    await o.put(`${A}/college/sections/${sec}/grades`, { entries: [{ learnerId: a, letter: 'A' }, { learnerId: b, letter: 'F' }] });
    const co = (await o.post(`${A}/placements/companies`, { name: 'Acme Tech' })).data.id;
    const drive = (await o.post(`${A}/placements/drives`, { companyId: co, roleTitle: 'Engineer', driveOn: '2027-01-20', minCgpa: 7, maxBacklogs: 0 })).data.id;
    assert.equal((await o.post(`${A}/placements/drives/${drive}/apply`, { learnerId: a })).data.error.code, 'no_consent');
    await o.post(`${A}/placements/consent`, { learnerId: a, granted: true, givenBy: 'Asha' }); await o.post(`${A}/placements/consent`, { learnerId: b, granted: true, givenBy: 'Ben' });
    assert.equal((await o.post(`${A}/placements/drives/${drive}/apply`, { learnerId: b })).data.error.code, 'not_eligible', 'failed grade means backlog and low CGPA');
    const app = (await o.post(`${A}/placements/drives/${drive}/apply`, { learnerId: a })).data.id;
    assert.equal((await o.get(`${A}/placements/drives/${drive}/candidates`)).data.candidates.length, 1);
    await o.post(`${A}/placements/consent`, { learnerId: a, granted: false, givenBy: 'Asha' });
    assert.equal((await o.get(`${A}/placements/drives/${drive}/candidates`)).data.candidates.length, 0, 'withdrawn consent removes them from what a company sees');
    await o.post(`${A}/placements/applications/${app}/status`, { status: 'offered', offerMinor: 80000000 });
    assert.equal((await o.get(`${A}/placements/stats`)).data.stats.learnersPlaced, 1);
    assert.equal((await o.put(`${A}/placements/alumni`, { learnerId: a, employer: 'Acme', showInDirectory: true })).status, 409, 'no consent now, so no directory listing');
    await o.post(`${A}/placements/consent`, { learnerId: a, granted: true, givenBy: 'Asha' });
    await o.put(`${A}/placements/alumni`, { learnerId: a, employer: 'Acme', roleTitle: 'Engineer', showInDirectory: true });
    assert.equal((await o.get(`${A}/placements/alumni`)).data.alumni.length, 1);
    // scholarship money lands as a receipted payment on the learner's invoice
    const inv = (await o.post(`${A}/fees/invoices`, { learnerId: a, kind: 'tuition', description: 'Sem 1', currency: 'INR', amountMinor: 500000, dueDate: '2027-01-10' })).data.id;
    const sch = (await o.post(`${A}/placements/scholarships`, { learnerId: a, provider: 'Tata Trust', amountMinor: 500000 })).data.id;
    assert.equal((await o.post(`${A}/placements/scholarships/${sch}/disburse`, { invoiceId: inv })).status, 409, 'not received yet');
    await o.post(`${A}/placements/scholarships/${sch}/received`);
    const d = await o.post(`${A}/placements/scholarships/${sch}/disburse`, { invoiceId: inv });
    assert.equal(d.status, 200); assert.ok(d.data.receiptNumber);
    assert.equal((await o.get(`${A}/placements/scholarships`)).data.scholarships[0].status, 'disbursed');
    assert.equal((await o.post(`${A}/placements/scholarships/${sch}/disburse`, { invoiceId: inv })).status, 409);
    const other = client(env.app);
    await other.post(`${A}/tenants`, { institution: 'plc2', name: 'Owner', email: 'o@plc2.test', password: PW, timezone: 'Asia/Kolkata' });
    assert.equal((await other.get(`${A}/placements/drives/${drive}/candidates`)).data.candidates.length, 0);
  });
});
