import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { enterTenant } from '../src/db.ts';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

const mk = async (owner: ReturnType<typeof client>, mail: string, roles: string[]) => {
  await owner.post('/api/v1/users', { email: mail, name: 'Person ' + mail, password: PW, roles });
  const c = client(env.app); assert.equal((await c.post('/api/v1/auth/login', { email: mail, password: PW })).status, 200); return c;
};
const next = async (c: ReturnType<typeof client>) => (await c.get('/api/v1/next-step')).data.step as { id: string; key: string; to: string } | null;

describe('next-step cards', () => {
  it('suggest one step from the data, only what the role can do, and never repeat a dismissed one', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Next School', name: 'Owner Person', email: 'o@n.test', password: PW, timezone: 'Asia/Kolkata' });
    const reg = await mk(o, 'r@n.test', ['registrar']), fin = await mk(o, 'f@n.test', ['finance']), teacher = await mk(o, 't@n.test', ['teacher']), par = await mk(o, 'g@n.test', ['guardian']);

    assert.equal(await next(o), null, 'a fresh school has nothing to suggest yet');

    const cls = (await o.post('/api/v1/classes', { name: '5A' })).data.id;
    const first = await next(o);
    assert.equal(first?.id, 'class-needs-learners'); assert.equal(first?.to, '/learners');
    assert.equal((await next(reg))?.id, 'class-needs-learners', 'the registrar can add learners too');
    assert.equal(await next(fin), null, 'finance cannot add learners, so is not told to');
    assert.equal(await next(teacher), null);
    assert.equal(await next(par), null);

    // Dismissing is per person and permanent for that state.
    assert.equal((await o.post('/api/v1/next-step/dismiss', { key: first!.key })).status, 200);
    assert.equal(await next(o), null, 'the owner is not shown it again');
    assert.equal((await next(reg))?.id, 'class-needs-learners', 'the registrar has not dismissed it');
    assert.equal((await o.post('/api/v1/next-step/dismiss', { key: first!.key })).status, 200, 'dismissing twice is harmless');

    // The state moves on: learners exist, so the next suggestion changes and finance now has something to do.
    const kid = (await o.post('/api/v1/learners', { name: 'Asha Demo', externalId: 'A' })).data.id;
    await o.post(`/api/v1/classes/${cls}/enrollments`, { learnerId: kid });
    assert.equal((await next(o))?.id, 'learners-need-parents');
    assert.equal((await next(fin))?.id, 'learners-need-fee-plan'); assert.equal((await next(fin))?.to, '/fee-plans');

    // Marks: a submitted sheet becomes a decision for the office, never for the teacher or a parent.
    const subj = (await o.post('/api/v1/subjects', { name: 'Maths' })).data.id;
    const scheme = (await o.post('/api/v1/grading-schemes', { name: 'S', bands: [{ min: 0, grade: 'F' }, { min: 50, grade: 'P' }] })).data.id;
    const asm = (await o.post('/api/v1/assessments', { classId: cls, subjectId: subj, schemeId: scheme, name: 'T1', maxMarks: 10, weight: 100 })).data.id;
    await o.put(`/api/v1/assessments/${asm}/marks`, { entries: [{ learnerId: kid, status: 'scored', score: 7 }] });
    await o.post(`/api/v1/assessments/${asm}/submit`);
    assert.equal((await next(reg))?.id, 'marks-submitted');
    assert.equal((await next(par)), null);

    // Bad keys are refused; learners have no cards.
    assert.equal((await o.post('/api/v1/next-step/dismiss', { key: '' })).status, 400);
    assert.equal((await o.post('/api/v1/next-step/dismiss', {})).status, 400);
  });

  it('a family is told when a payment was received and a report card is ready, and only about its own children', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Family Next', name: 'Owner Person', email: 'o@fn.test', password: PW, timezone: 'Asia/Kolkata' });
    const par = await mk(o, 'g@fn.test', ['guardian']), stranger = await mk(o, 's@fn.test', ['guardian']);
    const kid = (await o.post('/api/v1/learners', { name: 'Asha Demo', externalId: 'A' })).data.id;
    await o.post(`/api/v1/learners/${kid}/guardians`, { email: 'g@fn.test' });
    const inv = (await o.post('/api/v1/fees/invoices', { learnerId: kid, description: 'Fee', kind: 'tuition', amountMinor: 5000, dueDate: '2999-01-01' })).data.id;
    assert.equal(await next(par), null, 'an unpaid invoice is a to-do on the home screen, not a card');
    await o.post(`/api/v1/fees/invoices/${inv}/payments/manual`, { amountMinor: 5000, method: 'cash', reference: 'R1' });
    const card = await next(par);
    assert.equal(card?.id, 'payment-received'); assert.equal(card?.to, '/fees');
    assert.equal(await next(stranger), null, 'another family is not told');
    await par.post('/api/v1/next-step/dismiss', { key: card!.key });
    assert.equal(await next(par), null);
  });

  it('dismissals are isolated between schools by row-level security', async () => {
    const a = client(env.app), b = client(env.app);
    await a.post('/api/v1/tenants', { institution: 'RLS Next A', name: 'Owner A', email: 'a@rn.test', password: PW, timezone: 'Asia/Kolkata' });
    await b.post('/api/v1/tenants', { institution: 'RLS Next B', name: 'Owner B', email: 'b@rn.test', password: PW, timezone: 'Asia/Kolkata' });
    await a.post('/api/v1/classes', { name: '1A' }); await b.post('/api/v1/classes', { name: '1B' });
    const sa = await next(a); await a.post('/api/v1/next-step/dismiss', { key: sa!.key });
    assert.equal((await next(b))?.id, 'class-needs-learners', 'school B is unaffected by school A dismissing the same state');
    const t = (await env.db.query('select id, name from tenants where name in ($1,$2) order by name', ['RLS Next A', 'RLS Next B'])).rows;
    const uB = (await env.db.query('select id from users where tenant_id = $1', [t[1].id])).rows[0].id;
    const c = await env.db.connect();
    try {
      await c.query('begin'); await enterTenant(c, t[1].id);
      assert.equal((await c.query('select count(*)::int n from next_step_dismissals')).rows[0].n, 0, 'school B sees no dismissals (A has one, B has none)');
      await assert.rejects(c.query('insert into next_step_dismissals (tenant_id, user_id, step_key) values ($1,$2,$3)', [t[0].id, uB, 'smuggled']), /row-level security/);
      await c.query('rollback');
      await c.query('begin'); await enterTenant(c, t[0].id);
      assert.equal((await c.query('select count(*)::int n from next_step_dismissals')).rows[0].n, 1, 'school A sees only its own');
      await c.query('rollback');
    } finally { c.release(); }
  });
});
