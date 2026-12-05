import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('staff records, leave, attendance and duties', () => {
  it('enforces balance, overlap and no self-approval; keeps attendance append-only; scopes duties', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Staff School', name: 'Owner', email: 'o@s.test', password: PW, timezone: 'Asia/Kolkata' });
    await o.post('/api/v1/users', { email: 't@s.test', name: 'Tara', password: PW, roles: ['teacher'] });
    await o.post('/api/v1/users', { email: 'g@s.test', name: 'Gita', password: PW, roles: ['guardian'] });
    const users = (await o.get('/api/v1/users')).data.users;
    const tara = users.find((u: any) => u.email === 't@s.test').id, gita = users.find((u: any) => u.email === 'g@s.test').id;

    assert.equal((await o.put(`/api/v1/staff/${tara}/profile`, { employeeNo: 'E-1', designation: 'Maths teacher' })).status, 200);
    assert.equal((await o.put(`/api/v1/staff/${gita}/profile`, { employeeNo: 'E-2' })).status, 404, 'a guardian is not staff');
    assert.equal((await o.put(`/api/v1/staff/${tara}/profile`, { employeeNo: 'E-1' })).status, 200, 'same person keeps their number');
    const staff = (await o.get('/api/v1/staff')).data.staff;
    assert.equal(staff.find((s: any) => s.id === tara).designation, null, 'profile is replaced as a whole');
    assert.ok(!staff.some((s: any) => s.id === gita), 'guardians are not listed as staff');

    const lt = (await o.post('/api/v1/leave/types', { name: 'Casual', annualDays: 3 })).data.id;
    assert.equal((await o.post('/api/v1/leave/types', { name: 'Casual', annualDays: 3 })).status, 409);
    const t = client(env.app); await t.post('/api/v1/auth/login', { email: 't@s.test', password: PW });
    assert.equal((await t.get('/api/v1/leave/types')).data.types[0].remaining, 3);
    const year = new Date().getFullYear();
    const mon = `${year}-03-02`, tue = `${year}-03-03`, wed = `${year}-03-04`; // 2 Mar may or may not be Monday; countDays skips only Sundays
    const first = await t.post('/api/v1/leave/requests', { typeId: lt, fromDay: mon, toDay: tue, reason: 'Family event' });
    assert.equal(first.status, 201);
    assert.equal((await t.post('/api/v1/leave/requests', { typeId: lt, fromDay: tue, toDay: wed, reason: 'Overlaps' })).status, 409, 'overlap refused');
    assert.equal((await t.post('/api/v1/leave/requests', { typeId: lt, fromDay: `${year}-06-01`, toDay: `${year}-06-30`, reason: 'Too long' })).status, 409, 'balance refused');
    assert.equal((await t.post(`/api/v1/leave/requests/${first.data.id}/decide`, { decision: 'approved' })).status, 403, 'teachers cannot decide');
    assert.equal((await t.get('/api/v1/staff')).status, 403);

    // The owner cannot approve their own request, but can approve Tara's.
    const ol = (await o.post('/api/v1/leave/requests', { typeId: lt, fromDay: `${year}-08-03`, toDay: `${year}-08-03`, reason: 'Own' })).data.id;
    assert.equal((await o.post(`/api/v1/leave/requests/${ol}/decide`, { decision: 'approved' })).status, 403);
    assert.equal((await o.post(`/api/v1/leave/requests/${first.data.id}/decide`, { decision: 'approved', note: 'Enjoy' })).status, 200);
    assert.equal((await o.post(`/api/v1/leave/requests/${first.data.id}/decide`, { decision: 'rejected' })).status, 409, 'already decided');
    assert.equal((await t.get('/api/v1/leave/types')).data.types[0].remaining, 3 - first.data.days);
    assert.equal((await t.get('/api/v1/leave/requests')).data.requests.length, 1, 'a teacher sees only their own');
    assert.equal((await o.get('/api/v1/leave/requests?state=approved')).data.requests.length, 1);

    // Attendance is append-only and rejects the future.
    const today = new Date().toISOString().slice(0, 10);
    assert.equal((await o.put('/api/v1/staff/attendance', { day: '2999-01-01', marks: [{ userId: tara, status: 'present' }] })).status, 400);
    assert.equal((await o.put('/api/v1/staff/attendance', { day: today, marks: [{ userId: tara, status: 'absent' }] })).data.saved, 1);
    assert.equal((await o.put('/api/v1/staff/attendance', { day: today, marks: [{ userId: tara, status: 'absent' }] })).data.saved, 0, 'no change, no new row');
    assert.equal((await o.put('/api/v1/staff/attendance', { day: today, marks: [{ userId: tara, status: 'present' }] })).data.saved, 1);
    assert.equal((await o.get(`/api/v1/staff/attendance?day=${today}`)).data.staff.find((s: any) => s.userId === tara).status, 'present');
    await assert.rejects(env.db.query('delete from staff_attendance'), /append-only/);

    // Duties: HR assigns, the teacher sees only theirs.
    assert.equal((await o.post('/api/v1/duty-roster', { userId: tara, day: today, startsAt: '08:00', endsAt: '08:30', duty: 'Gate' })).status, 201);
    assert.equal((await o.post('/api/v1/duty-roster', { userId: tara, day: today, startsAt: '08:00', endsAt: '09:00', duty: 'Gate again' })).status, 409);
    await o.post('/api/v1/duty-roster', { userId: (await o.get('/api/v1/staff')).data.staff.find((s: any) => s.email === 'o@s.test').id, day: today, startsAt: '12:00', endsAt: '12:30', duty: 'Lunch' });
    assert.equal((await t.get(`/api/v1/duty-roster?from=${today}&to=${today}`)).data.duties.length, 1);
    assert.equal((await o.get(`/api/v1/duty-roster?from=${today}&to=${today}`)).data.duties.length, 2);
  });
});
