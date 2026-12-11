import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { gradeFor, roundHalfUp, subjectPercent } from '../src/grading.ts';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('grading maths', () => {
  it('rounds half up and weights assessments, re-basing for absent and exempt, counting missing as zero', () => {
    assert.equal(roundHalfUp(2.675, 2), 2.68); assert.equal(roundHalfUp(66.25, 1), 66.3);
    const sc = (score: number) => ({ entry: { status: 'scored' as const, score }, max: 50, weight: 0 });
    assert.equal(subjectPercent([{ ...sc(40), weight: 30 }, { ...sc(25), weight: 70 }]), 59); // 80*.3 + 50*.7
    assert.equal(subjectPercent([{ ...sc(40), weight: 30 }, { entry: { status: 'exempt', score: null }, max: 50, weight: 70 }]), 80);
    assert.equal(subjectPercent([{ ...sc(40), weight: 50 }, { entry: { status: 'missing', score: null }, max: 50, weight: 50 }]), 40);
    assert.equal(subjectPercent([{ entry: { status: 'absent', score: null }, max: 50, weight: 100 }]), null);
    assert.equal(gradeFor(89.9, [{ min: 90, grade: 'A' }, { min: 75, grade: 'B' }, { min: 0, grade: 'C' }]), 'B');
  });
});

describe('marks, moderation and report cards', () => {
  it('runs the whole workflow with the right permissions, hides unreleased results and versions report cards', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Marks School', name: 'Owner Person', email: 'o@m.test', password: PW });
    const mk = async (mail: string, roles: string[]) => { await o.post('/api/v1/users', { email: mail, name: 'Person ' + mail, password: PW, roles }); const c = client(env.app); await c.post('/api/v1/auth/login', { email: mail, password: PW }); return c; };
    const teacher = await mk('t@m.test', ['teacher']), stranger = await mk('t2@m.test', ['teacher']), parent = await mk('g@m.test', ['guardian']), parent2 = await mk('g2@m.test', ['guardian']);
    const users = (await o.get('/api/v1/users')).data.users as any[];
    const year = (await o.post('/api/v1/academic/years', { name: 'Y1', startsOn: '2026-04-01', endsOn: '2027-03-31' })).data.id;
    const cls = (await o.post('/api/v1/classes', { name: '7A' })).data.id;
    await o.post(`/api/v1/classes/${cls}/year`, { yearId: year });
    await o.post(`/api/v1/classes/${cls}/teachers`, { userId: users.find((u) => u.email === 't@m.test').id });
    const learners: string[] = [];
    for (const n of ['Asha', 'Ben']) { const id = (await o.post('/api/v1/learners', { name: n + ' Demo', externalId: n })).data.id; learners.push(id); await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: id }); }
    await o.post(`/api/v1/learners/${learners[0]}/guardians`, { email: 'g@m.test' });
    await o.post(`/api/v1/learners/${learners[1]}/guardians`, { email: 'g2@m.test' });
    const scheme = (await o.post('/api/v1/grading-schemes', { name: 'Std', bands: [{ min: 75, grade: 'A' }, { min: 50, grade: 'B' }, { min: 0, grade: 'C' }] })).data;
    assert.equal(scheme.version, 1);
    assert.equal((await o.post('/api/v1/grading-schemes', { name: 'Std', bands: [{ min: 50, grade: 'P' }, { min: 0, grade: 'F' }] })).data.version, 2);
    assert.equal((await o.post('/api/v1/grading-schemes', { name: 'NoZero', bands: [{ min: 50, grade: 'P' }] })).status, 400);
    const subj = (await o.post('/api/v1/subjects', { name: 'Maths' })).data.id;

    assert.equal((await stranger.post('/api/v1/assessments', { classId: cls, subjectId: subj, schemeId: scheme.id, name: 'x', maxMarks: 10, weight: 10 })).status, 403);
    const mkA = async (name: string, max: number, weight: number) => (await teacher.post('/api/v1/assessments', { classId: cls, subjectId: subj, schemeId: scheme.id, name, maxMarks: max, weight })).data.id as string;
    const quiz = await mkA('Quiz', 50, 30), exam = await mkA('Exam', 100, 70);
    assert.equal((await stranger.get(`/api/v1/assessments/${quiz}/marks`)).status, 404);

    // validation: out of range score, unknown student, CSV preview
    assert.equal((await teacher.put(`/api/v1/assessments/${quiz}/marks`, { entries: [{ learnerId: learners[0], status: 'scored', score: 51 }] })).status, 400);
    const prev = await teacher.raw('POST', `/api/v1/assessments/${quiz}/marks/csv`, 'student_id,score\nAsha,40\nZed,10\nBen,abc\n');
    assert.equal(prev.data.applied, false); assert.equal(prev.data.issues.length, 2);
    const csv = await teacher.raw('POST', `/api/v1/assessments/${quiz}/marks/csv?dryRun=0`, 'student_id,status,score\nAsha,scored,40\nBen,exempt,\n');
    assert.equal(csv.data.applied, true);
    assert.equal((await teacher.put(`/api/v1/assessments/${exam}/marks`, { entries: [{ learnerId: learners[0], status: 'scored', score: 50 }] })).data.saved, 1);
    assert.equal((await teacher.post(`/api/v1/assessments/${exam}/submit`)).status, 409); // Ben has no entry yet
    await teacher.put(`/api/v1/assessments/${exam}/marks`, { entries: [{ learnerId: learners[1], status: 'scored', score: 90 }] });

    // workflow gates
    assert.equal((await teacher.post(`/api/v1/assessments/${quiz}/approve`)).status, 403);
    for (const a of [quiz, exam]) assert.equal((await teacher.post(`/api/v1/assessments/${a}/submit`)).status, 200);
    assert.equal((await teacher.put(`/api/v1/assessments/${quiz}/marks`, { entries: [{ learnerId: learners[0], status: 'scored', score: 41 }] })).status, 403); // locked for the teacher
    assert.equal((await o.post(`/api/v1/assessments/${quiz}/release`)).status, 409); // not approved yet
    for (const a of [quiz, exam]) assert.equal((await o.post(`/api/v1/assessments/${a}/approve`)).status, 200);

    // nothing is visible to families before release
    assert.deepEqual((await parent.get('/api/v1/report-cards')).data.reportCards, []);
    assert.equal((await o.post('/api/v1/report-cards/issue', { learnerId: learners[0], yearId: year })).status, 409);
    for (const a of [quiz, exam]) assert.equal((await o.post(`/api/v1/assessments/${a}/release`)).status, 200);

    // Asha: quiz 40/50=80% (w30) + exam 50% (w70) = 24 + 35 = 59 -> B. Ben: quiz exempt; exam 90 -> A (re-based)
    const pa = (await o.post('/api/v1/report-cards/preview', { learnerId: learners[0], yearId: year })).data;
    assert.equal(pa.subjects[0].percent, 59); assert.equal(pa.subjects[0].grade, 'B');
    const pb = (await o.post('/api/v1/report-cards/preview', { learnerId: learners[1], yearId: year })).data;
    assert.equal(pb.subjects[0].percent, 90); assert.equal(pb.subjects[0].grade, 'A');
    assert.deepEqual((await parent.get('/api/v1/report-cards')).data.reportCards, [], 'preview is not publication');

    const v1 = (await o.post('/api/v1/report-cards/issue', { learnerId: learners[0], yearId: year })).data;
    assert.equal(v1.version, 1);
    assert.equal((await parent.get('/api/v1/report-cards')).data.reportCards.length, 1);
    assert.equal((await parent2.get('/api/v1/report-cards')).data.reportCards.length, 0, 'another family sees nothing');
    assert.equal((await o.post('/api/v1/report-cards/issue', { learnerId: learners[0], yearId: year })).status, 400, 'reissue needs a reason');

    // audited correction after release, then reissue: v2 replaces v1; the family sees only v2; history keeps v1
    assert.equal((await o.put(`/api/v1/assessments/${exam}/marks`, { entries: [{ learnerId: learners[0], status: 'scored', score: 60 }] })).status, 400); // no reason
    assert.equal((await o.put(`/api/v1/assessments/${exam}/marks`, { entries: [{ learnerId: learners[0], status: 'scored', score: 60, reason: 'recheck found missed page' }] })).data.saved, 1);
    const v2 = (await o.post('/api/v1/report-cards/issue', { learnerId: learners[0], yearId: year, reason: 'marks corrected after recheck' })).data;
    assert.equal(v2.version, 2);
    const fam = (await parent.get('/api/v1/report-cards')).data.reportCards;
    assert.equal(fam.length, 1); assert.equal(fam[0].version, 2); assert.equal(fam[0].data.subjects[0].percent, 66);
    const pdf = await parent.bytes(`/api/v1/report-cards/${v2.id}/pdf`);
    assert.equal(pdf.status, 200); assert.equal(pdf.type, 'application/pdf');
    assert.equal((await parent2.bytes(`/api/v1/report-cards/${v2.id}/pdf`)).status, 404, 'another family cannot print it');
    const staffView = (await o.get('/api/v1/report-cards')).data.reportCards;
    assert.equal(staffView.length, 2); assert.equal(staffView.find((r: any) => r.version === 1).withdrawn, true);
    assert.equal((await o.post(`/api/v1/report-cards/${v2.id}/withdraw`, { reason: 'issued in error' })).status, 200);
    assert.equal((await parent.get('/api/v1/report-cards')).data.reportCards.length, 0);
    assert.equal((await parent.bytes(`/api/v1/report-cards/${v2.id}/pdf`)).status, 404, 'withdrawn cards are not printable by families');
    // snapshots cannot be edited even with SQL
    await assert.rejects(env.db.query(`update report_cards set data = '{}'`));
    assert.ok((await o.get('/api/v1/audit')).status !== 500);
  });
});

describe('report cards across several subjects', () => {
  it('shows every subject with totals and an overall result, keeps terms straight, and issues a whole class without touching existing cards', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Many Subjects School', name: 'Owner', email: 'o@ms.test', password: PW });
    const year = (await o.post('/api/v1/academic/years', { name: 'Y2', startsOn: '2026-04-01', endsOn: '2027-03-31' })).data.id;
    const t1 = (await o.post(`/api/v1/academic/years/${year}/terms`, { name: 'Term 1', startsOn: '2026-04-01', endsOn: '2026-09-30' })).data.id;
    const otherYear = (await o.post('/api/v1/academic/years', { name: 'Y3', startsOn: '2028-04-01', endsOn: '2029-03-31' })).data.id;
    const cls = (await o.post('/api/v1/classes', { name: '8B' })).data.id;
    await o.post(`/api/v1/classes/${cls}/year`, { yearId: year });
    const ids: string[] = [];
    for (const n of ['Cara', 'Dev', 'Esha']) { const id = (await o.post('/api/v1/learners', { name: n, externalId: n })).data.id; ids.push(id); await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: id }); }
    const scheme = (await o.post('/api/v1/grading-schemes', { name: 'Std', bands: [{ min: 75, grade: 'A' }, { min: 50, grade: 'B' }, { min: 0, grade: 'C' }] })).data.id;
    const release = async (subject: string, max: number, scores: Record<string, number | 'absent'>) => {
      const sid = (await o.post('/api/v1/subjects', { name: subject })).data.id;
      const a = (await o.post('/api/v1/assessments', { classId: cls, subjectId: sid, schemeId: scheme, termId: t1, name: `${subject} test`, maxMarks: max, weight: 100 })).data.id;
      const entries = ids.map((id, i) => ({ learnerId: id, ...(scores[i] === undefined ? { status: 'exempt' } : scores[i] === 'absent' ? { status: 'absent' } : { status: 'scored', score: scores[i] }) }));
      await o.put(`/api/v1/assessments/${a}/marks`, { entries });
      for (const step of ['submit', 'approve', 'release']) assert.equal((await o.post(`/api/v1/assessments/${a}/${step}`)).status, 200, step);
    };
    // Cara: Maths 80/100, Science 30/50 (60%), English absent. Dev: 40, 45/50 (90%), 70. Esha is exempt from the other two, so only Maths counts for her.
    await release('Maths', 100, { 0: 80, 1: 40, 2: 90 });
    await release('Science', 50, { 0: 30, 1: 45 });
    await release('English', 100, { 0: 'absent', 1: 70 });

    const cara = (await o.post('/api/v1/report-cards/preview', { learnerId: ids[0], yearId: year, termId: t1 })).data;
    assert.deepEqual(cara.subjects.map((s: any) => s.subject), ['English', 'Maths', 'Science']);
    const bySub = (r: any, n: string) => r.subjects.find((s: any) => s.subject === n);
    assert.equal(bySub(cara, 'Maths').percent, 80); assert.equal(bySub(cara, 'Maths').grade, 'A');
    assert.equal(bySub(cara, 'Science').percent, 60); assert.equal(bySub(cara, 'Science').obtained, 30); assert.equal(bySub(cara, 'Science').outOf, 50);
    assert.equal(bySub(cara, 'English').percent, null, 'absent for the only assessment is no result, not zero');
    assert.equal(cara.overall.percent, 70, 'average of the two subjects that have a result'); assert.equal(cara.overall.grade, 'B');
    assert.equal(cara.overall.subjects, 2); assert.equal(cara.overall.of, 3);
    const dev = (await o.post('/api/v1/report-cards/preview', { learnerId: ids[1], yearId: year, termId: t1 })).data;
    assert.equal(dev.overall.percent, 66.7); assert.equal(dev.overall.subjects, 3);

    // Optional pass mark: Cara's Science is 60%, so a 65 mark fails that subject and the learner; 55 passes everything that has a result.
    const hard = (await o.post('/api/v1/report-cards/preview', { learnerId: ids[0], yearId: year, termId: t1, passPercent: 65 })).data;
    assert.equal(bySub(hard, 'Science').result, 'fail'); assert.equal(bySub(hard, 'Maths').result, 'pass'); assert.equal(bySub(hard, 'English').result, null); assert.equal(hard.overall.result, 'fail');
    assert.equal((await o.post('/api/v1/report-cards/preview', { learnerId: ids[0], yearId: year, termId: t1, passPercent: 55 })).data.overall.result, 'pass');
    assert.equal(cara.overall.result, null, 'no pass mark, no pass or fail');
    assert.equal((await o.post('/api/v1/report-cards/preview', { learnerId: ids[0], yearId: year, termId: t1, passPercent: 120 })).status, 400);

    // A term from another year is refused; a term-less card (whole year) is a separate card from the term card.
    assert.equal((await o.post('/api/v1/report-cards/preview', { learnerId: ids[0], yearId: otherYear, termId: t1 })).status, 400);
    const termCard = await o.post('/api/v1/report-cards/issue', { learnerId: ids[0], yearId: year, termId: t1 });
    assert.equal(termCard.status, 201); assert.equal(termCard.data.version, 1);
    const wholeYear = await o.post('/api/v1/report-cards/issue', { learnerId: ids[0], yearId: year });
    assert.equal(wholeYear.status, 201); assert.equal(wholeYear.data.version, 1, 'a different period starts its own version count');
    const saved = (await o.get(`/api/v1/report-cards?learnerId=${ids[0]}`)).data.reportCards.find((r: any) => r.id === termCard.data.id);
    assert.equal(saved.data.termName, 'Term 1'); assert.equal(saved.data.className, '8B'); assert.equal(saved.data.yearName, 'Y2');
    assert.equal(saved.data.subjects.length, 3);
    const pdf = await o.bytes(`/api/v1/report-cards/${termCard.data.id}/pdf`);
    assert.equal(pdf.status, 200); assert.equal(pdf.type, 'application/pdf');

    // Class-wide issue: Cara already has the term card, so she is left alone; Dev and Esha get theirs.
    const bulk = await o.post('/api/v1/report-cards/issue-class', { classId: cls, yearId: year, termId: t1 });
    assert.equal(bulk.status, 200); assert.equal(bulk.data.issued, 2); assert.equal(bulk.data.alreadyIssued, 1); assert.deepEqual(bulk.data.noResults, []);
    const again = (await o.post('/api/v1/report-cards/issue-class', { classId: cls, yearId: year, termId: t1 })).data;
    assert.equal(again.issued, 0); assert.equal(again.alreadyIssued, 3, 'running it twice changes nothing');
    assert.equal((await o.get(`/api/v1/report-cards?learnerId=${ids[0]}`)).data.reportCards.filter((r: any) => r.termId === t1).length, 1, 'Cara was not reissued');
    assert.equal((await o.post('/api/v1/report-cards/issue-class', { classId: cls, yearId: otherYear })).data.noResults.length, 3, 'nothing released for that year');
  });
});

