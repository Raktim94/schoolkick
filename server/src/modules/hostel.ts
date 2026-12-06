import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, isoDay, str, todayIn, uuid } from '../validate.ts';
import { enqueueForGuardians } from '../notify.ts';
import { nextNumber } from '../numbering.ts';

const STAFF = ['owner', 'registrar'] as const;
const MEALS = ['breakfast', 'lunch', 'snacks', 'dinner'];
const dupe = (m: string) => (e: any) => { if (e.code === '23505') throw bad(m); throw e; };

export function hostelModule(k: Kernel) {
  const learner = async (x: Ctx, id: unknown) => {
    const l = (await x.q.query('select id from learners where id::text = $1 and tenant_id = $2 and not archived', [uuid(id, 'learnerId'), x.p.tenantId])).rows[0];
    if (!l) throw new ApiError(404, 'not_found', 'Learner not found');
    return l.id as string;
  };
  k.secure('post', '/hostel/blocks', [...STAFF], 'Add a block', async (x) => {
    const b = await x.body();
    return x.c.json({ id: (await x.q.query('insert into hostel_blocks (tenant_id, name) values ($1,$2) returning id', [x.p.tenantId, str(b.name, 'name', 1, 60)]).catch(dupe('That block already exists'))).rows[0].id }, 201);
  });
  k.secure('post', '/hostel/rooms', [...STAFF], 'Add a room with a number of beds (A, B, C…)', async (x) => {
    const b = await x.body(), beds = Number(b.beds ?? 1);
    if (!Number.isInteger(beds) || beds < 1 || beds > 20) throw bad('beds must be 1 to 20');
    const r = (await x.q.query(`insert into hostel_rooms (tenant_id, block_id, name) select $1, id, $3 from hostel_blocks where id::text = $2 and tenant_id = $1 returning id`, [x.p.tenantId, uuid(b.blockId, 'blockId'), str(b.name, 'name', 1, 40)]).catch(dupe('That room already exists'))).rows[0];
    if (!r) throw new ApiError(404, 'not_found', 'Block not found');
    for (let i = 0; i < beds; i++) await x.q.query('insert into hostel_beds (tenant_id, room_id, label) values ($1,$2,$3)', [x.p.tenantId, r.id, String.fromCharCode(65 + i)]);
    return x.c.json({ id: r.id, beds }, 201);
  });
  k.secure('get', '/hostel/beds', [...STAFF], 'Every bed and who is in it', async ({ q, p }) => ({
    beds: (await q.query(`select bd.id, bl.name as block, r.name as room, bd.label, l.name as learner, a.from_on::text as "since" from hostel_beds bd join hostel_rooms r on r.id = bd.room_id join hostel_blocks bl on bl.id = r.block_id
      left join hostel_allocations a on a.bed_id = bd.id and a.to_on is null left join learners l on l.id = a.learner_id where bd.tenant_id = $1 order by bl.name, r.name, bd.label`, [p.tenantId])).rows }));
  k.secure('post', '/hostel/allocations', [...STAFF], 'Put a learner in a bed (moves them if they already have one; history is kept)', async (x) => {
    const b = await x.body(), lid = await learner(x, b.learnerId), bed = uuid(b.bedId, 'bedId');
    if (!(await x.q.query('select 1 from hostel_beds where id::text = $1 and tenant_id = $2', [bed, x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'Bed not found');
    await x.q.query('update hostel_allocations set to_on = current_date where learner_id = $1 and to_on is null', [lid]);
    const r = await x.q.query('insert into hostel_allocations (tenant_id, bed_id, learner_id, created_by) values ($1,$2,$3,$4) returning id', [x.p.tenantId, bed, lid, x.p.userId])
      .catch((e) => { if (e.code === '23505') throw new ApiError(409, 'bed_taken', 'That bed is already allocated'); throw e; });
    await x.audit('hostel.allocate', 'learner', lid, { bedId: bed });
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('post', '/hostel/allocations/vacate', [...STAFF], 'End a learner’s stay', async (x) => {
    const b = await x.body();
    const r = await x.q.query('update hostel_allocations set to_on = current_date where learner_id::text = $1 and tenant_id = $2 and to_on is null returning id', [uuid(b.learnerId, 'learnerId'), x.p.tenantId]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Not currently in a bed');
    return { ok: true };
  });
  k.secure('get', '/hostel/allocations/history', [...STAFF], 'Allocation history for one learner', async (x) => ({
    history: (await x.q.query(`select a.id, bl.name as block, r.name as room, bd.label, a.from_on::text as "from", a.to_on::text as "to" from hostel_allocations a join hostel_beds bd on bd.id = a.bed_id join hostel_rooms r on r.id = bd.room_id join hostel_blocks bl on bl.id = r.block_id
      where a.tenant_id = $1 and a.learner_id::text = $2 order by a.from_on desc, a.id`, [x.p.tenantId, uuid(x.qs('learnerId'), 'learnerId')])).rows }));
  k.secure('post', '/hostel/fees', ['owner', 'registrar', 'finance'], 'Raise a hostel fee invoice', async (x) => {
    const b = await x.body(), lid = await learner(x, b.learnerId), amt = Number(b.amountMinor);
    if (!Number.isInteger(amt) || amt <= 0) throw bad('amountMinor must be a positive whole number');
    const cur = (await x.q.query('select currency from tenants where id = $1', [x.p.tenantId])).rows[0].currency;
    const number = await nextNumber(x.q, x.p.tenantId, 'invoice', 'INV');
    const r = await x.q.query(`insert into invoices (tenant_id, learner_id, number, kind, description, currency, amount_minor, due_date, created_by) values ($1,$2,$3,'other',$4,$5,$6,$7,$8) returning id`,
      [x.p.tenantId, lid, number, str(b.description ?? 'Hostel fee', 'description', 2, 200), cur, amt, isoDay(b.dueDate, 'dueDate'), x.p.userId]);
    return x.c.json({ id: r.rows[0].id, number }, 201);
  });

  // ---- outpass: for a minor, approval is refused unless a guardian can be told, and the notice goes out with the approval ----
  k.secure('post', '/hostel/outpasses', [...STAFF], 'Request an outpass for a boarder', async (x) => {
    const b = await x.body(), lid = await learner(x, b.learnerId);
    const leave = new Date(String(b.leaveAt)), back = new Date(String(b.returnBy));
    if (isNaN(+leave) || isNaN(+back) || back <= leave) throw bad('returnBy must be after leaveAt (ISO date-times)');
    const r = await x.q.query('insert into hostel_outpasses (tenant_id, learner_id, leave_at, return_by, reason, created_by) values ($1,$2,$3,$4,$5,$6) returning id', [x.p.tenantId, lid, leave, back, str(b.reason, 'reason', 3, 300), x.p.userId]);
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('post', '/hostel/outpasses/:id/decide', [...STAFF], 'Approve or reject an outpass', async (x) => {
    const b = await x.body();
    if (!['approve', 'reject'].includes(String(b.decision))) throw bad('decision must be approve or reject');
    const o = (await x.q.query(`select o.id, o.learner_id, o.status, p.dob, (select count(*)::int from guardianships g join users u on u.id = g.user_id and u.active where g.learner_id = o.learner_id) as guardians
      from hostel_outpasses o left join learner_profiles p on p.learner_id = o.learner_id where o.id::text = $1 and o.tenant_id = $2 for update of o`, [x.param('id'), x.p.tenantId])).rows[0];
    if (!o) throw new ApiError(404, 'not_found', 'Outpass not found');
    if (o.status !== 'pending') throw new ApiError(409, 'decided', 'Already decided');
    if (b.decision === 'reject') { await x.q.query(`update hostel_outpasses set status = 'rejected', decided_by = $2 where id = $1`, [o.id, x.p.userId]); return { status: 'rejected' }; }
    const minor = !o.dob || (Date.now() - Date.parse(o.dob)) / 31_557_600_000 < 18;
    if (minor && !o.guardians) throw new ApiError(409, 'no_guardian', 'This learner is a minor with no linked guardian to notify. Link a guardian first.');
    await x.q.query(`update hostel_outpasses set status = 'approved', decided_by = $2, guardian_notified = $3 where id = $1`, [o.id, x.p.userId, minor], );
    if (minor) await enqueueForGuardians(x.q, x.p.tenantId, o.learner_id, 'outpass', `outpass:${o.id}`);
    await x.audit('hostel.outpass', 'learner', o.learner_id, { decision: 'approved', notified: minor });
    return { status: 'approved', guardianNotified: minor };
  });
  k.secure('post', '/hostel/outpasses/:id/returned', [...STAFF], 'Mark the boarder back', async (x) => {
    const r = await x.q.query(`update hostel_outpasses set status = 'returned' where id::text = $1 and tenant_id = $2 and status = 'approved' returning id`, [x.param('id'), x.p.tenantId]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'No approved outpass with that id');
    return { ok: true };
  });
  k.secure('get', '/hostel/outpasses', [...STAFF], 'Outpasses, newest first', async ({ q, p }) => ({
    outpasses: (await q.query(`select o.id, l.name as learner, o.leave_at as "leaveAt", o.return_by as "returnBy", o.reason, o.status, o.guardian_notified as "guardianNotified" from hostel_outpasses o join learners l on l.id = o.learner_id where o.tenant_id = $1 order by o.created_at desc limit 200`, [p.tenantId])).rows }));

  // ---- mess ----
  k.secure('put', '/hostel/mess/menu', [...STAFF], 'Set a day’s menu for a meal', async (x) => {
    const b = await x.body();
    if (!MEALS.includes(String(b.meal))) throw bad(`meal must be one of ${MEALS.join(', ')}`);
    await x.q.query('insert into mess_menus (tenant_id, day, meal, menu) values ($1,$2,$3,$4) on conflict (tenant_id, day, meal) do update set menu = excluded.menu', [x.p.tenantId, isoDay(b.day, 'day'), b.meal, str(b.menu, 'menu', 2, 300)]);
    return { ok: true };
  });
  k.secure('get', '/hostel/mess/menu', [...STAFF], 'Menus from a day onward', async (x) => ({
    menus: (await x.q.query(`select day::text, meal, menu from mess_menus where tenant_id = $1 and day >= $2 order by day, array_position(array['breakfast','lunch','snacks','dinner'], meal) limit 60`, [x.p.tenantId, isoDay(x.qs('from') ?? todayIn(x.p.timezone), 'from')])).rows }));
  k.secure('post', '/hostel/mess/attendance', [...STAFF], 'Record who ate a meal', async (x) => {
    const b = await x.body(), ids: unknown[] = Array.isArray(b.learnerIds) ? b.learnerIds : [];
    if (!MEALS.includes(String(b.meal)) || !ids.length || ids.length > 500) throw bad('meal and 1 to 500 learnerIds are required');
    let n = 0;
    for (const id of ids) n += (await x.q.query(`insert into mess_attendance (tenant_id, learner_id, day, meal) select $1, id, $3, $4 from learners where id::text = $2 and tenant_id = $1 on conflict do nothing`, [x.p.tenantId, uuid(id, 'learnerId'), b.day ? isoDay(b.day, 'day') : todayIn(x.p.timezone), b.meal])).rowCount ?? 0;
    return { recorded: n };
  });

  // ---- visitors and complaints ----
  k.secure('post', '/hostel/visitors', [...STAFF], 'Sign in a visitor to a boarder', async (x) => {
    const b = await x.body();
    return x.c.json({ id: (await x.q.query('insert into hostel_visitors (tenant_id, learner_id, visitor_name, relation, created_by) values ($1,$2,$3,$4,$5) returning id', [x.p.tenantId, await learner(x, b.learnerId), str(b.visitorName, 'visitorName', 2, 120), b.relation ? str(b.relation, 'relation', 2, 60) : null, x.p.userId])).rows[0].id }, 201);
  });
  k.secure('post', '/hostel/visitors/:id/out', [...STAFF], 'Sign a hostel visitor out', async (x) => {
    if (!(await x.q.query('update hostel_visitors set out_at = now() where id::text = $1 and tenant_id = $2 and out_at is null returning id', [x.param('id'), x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'No visitor currently signed in with that id');
    return { ok: true };
  });
  k.secure('get', '/hostel/visitors', [...STAFF], 'Hostel visitors, newest first', async ({ q, p }) => ({
    visitors: (await q.query(`select v.id, l.name as learner, v.visitor_name as "visitorName", v.relation, v.in_at as "inAt", v.out_at as "outAt" from hostel_visitors v join learners l on l.id = v.learner_id where v.tenant_id = $1 order by v.in_at desc limit 200`, [p.tenantId])).rows }));
  k.secure('post', '/hostel/complaints', [...STAFF], 'Log a hostel complaint', async (x) => {
    const b = await x.body();
    return x.c.json({ id: (await x.q.query('insert into hostel_complaints (tenant_id, learner_id, body, created_by) values ($1,$2,$3,$4) returning id', [x.p.tenantId, b.learnerId ? await learner(x, b.learnerId) : null, str(b.body, 'body', 3, 1000), x.p.userId])).rows[0].id }, 201);
  });
  k.secure('post', '/hostel/complaints/:id/resolve', [...STAFF], 'Resolve a complaint with a note', async (x) => {
    const b = await x.body();
    if (!(await x.q.query(`update hostel_complaints set status = 'resolved', resolution = $3 where id::text = $1 and tenant_id = $2 and status = 'open' returning id`, [x.param('id'), x.p.tenantId, str(b.resolution, 'resolution', 3, 500)])).rowCount) throw new ApiError(404, 'not_found', 'No open complaint with that id');
    return { ok: true };
  });
  k.secure('get', '/hostel/complaints', [...STAFF], 'Complaints, open first', async ({ q, p }) => ({
    complaints: (await q.query(`select c.id, l.name as learner, c.body, c.status, c.resolution, c.created_at as "createdAt" from hostel_complaints c left join learners l on l.id = c.learner_id where c.tenant_id = $1 order by (c.status = 'open') desc, c.created_at desc limit 200`, [p.tenantId])).rows }));
}
