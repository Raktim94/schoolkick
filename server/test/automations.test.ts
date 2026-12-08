import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

// 2026-12-08 is a Tuesday. Asia/Kolkata is UTC+5:30.
const at0830 = new Date('2026-12-08T03:00:00Z'); // 08:30 school time: too early for the nudge
const at1030 = new Date('2026-12-08T05:00:00Z'); // 10:30 school time
const saturday = new Date('2026-12-12T05:00:00Z'); // 10:30 on a Saturday

describe('automatic reminders: settings and attendance nudge', () => {
  it('both reminders are off by default, owner-only to change, and the attendance nudge reaches only classes with no register', async () => {
    const { runAttendanceNudges } = await import('../src/modules/nudges.ts');
    const owner = client(env.app);
    assert.equal((await owner.post('/api/v1/tenants', { institution: 'Auto School', name: 'Owner', email: 'o@auto.test', password: PW, timezone: 'Asia/Kolkata' })).status, 201);
    await owner.post('/api/v1/users', { email: 'reg@auto.test', name: 'Registrar', password: PW, roles: ['registrar'] });
    const reg = client(env.app);
    await reg.post('/api/v1/auth/login', { email: 'reg@auto.test', password: PW });
    await owner.post('/api/v1/users', { email: 'teach@auto.test', name: 'Teacher', password: PW, roles: ['teacher'] });
    const teacher = (await owner.get('/api/v1/users')).data.users.find((u: any) => u.email === 'teach@auto.test');
    await owner.post('/api/v1/users', { email: 'teach2@auto.test', name: 'Teacher Two', password: PW, roles: ['teacher'] });
    const t2 = (await owner.get('/api/v1/users')).data.users.find((u: any) => u.email === 'teach2@auto.test');

    const classA = (await owner.post('/api/v1/classes', { name: '6A' })).data.id;
    const classB = (await owner.post('/api/v1/classes', { name: '6B' })).data.id;
    await owner.post(`/api/v1/classes/${classA}/teachers`, { userId: teacher.id });
    await owner.post(`/api/v1/classes/${classB}/teachers`, { userId: t2.id });
    const l1 = (await owner.post('/api/v1/learners', { name: 'Auto One', externalId: 'AU-1' })).data.id;
    const l2 = (await owner.post('/api/v1/learners', { name: 'Auto Two', externalId: 'AU-2' })).data.id;
    await owner.post(`/api/v1/classes/${classA}/enrollments`, { learnerId: l1 });
    await owner.post(`/api/v1/classes/${classB}/enrollments`, { learnerId: l2 });

    // Defaults and permissions.
    assert.deepEqual((await owner.get('/api/v1/automations')).data, { feeReminders: false, attendanceNudge: false });
    assert.equal((await reg.get('/api/v1/automations')).status, 403);
    assert.equal((await reg.put('/api/v1/automations', { attendanceNudge: true })).status, 403);
    assert.equal((await owner.put('/api/v1/automations', { attendanceNudge: 'yes' })).status, 400);
    assert.deepEqual((await owner.put('/api/v1/automations', { attendanceNudge: true })).data, { feeReminders: false, attendanceNudge: true });

    // Before 10:00 nothing goes out, even though the switch is on.
    assert.equal(await runAttendanceNudges(env.db, at0830), 0);
    // Class 6A takes its register today; 6B does not.
    assert.equal((await owner.put(`/api/v1/classes/${classA}/attendance`, { day: '2026-12-08', marks: [{ learnerId: l1, status: 'present' }] })).status, 200);
    // 10:30 on a school day: one reminder, to the teacher of 6B only.
    assert.equal(await runAttendanceNudges(env.db, at1030), 1);
    // Once per school day.
    assert.equal(await runAttendanceNudges(env.db, at1030), 0);
    // Weekends are skipped.
    assert.equal(await runAttendanceNudges(env.db, saturday), 0);
    const rows = (await env.db.query("select recipient_user_id from notifications where template = 'attendance_missing'")).rows;
    assert.deepEqual(rows.map((r) => r.recipient_user_id), [t2.id]);
  });
});
