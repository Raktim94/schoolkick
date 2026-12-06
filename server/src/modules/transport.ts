import { ApiError } from '../kernel.ts';
import type { Kernel } from '../kernel.ts';
import { bad, isoDay, str, todayIn, uuid } from '../validate.ts';
import { enqueueForGuardians } from '../notify.ts';
import { nextNumber } from '../numbering.ts';

const STAFF = ['owner', 'registrar'] as const;
const time = (v: unknown, f: string) => { if (v == null || v === '') return null; if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw bad(`${f} must be HH:MM`); return v; };
const int = (v: unknown, f: string, lo: number, hi: number) => { const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw bad(`${f} must be a whole number from ${lo} to ${hi}`); return n; };

export function transportModule(k: Kernel) {
  k.secure('post', '/transport/routes', [...STAFF], 'Add a route', async (x) => {
    const b = await x.body();
    const r = await x.q.query('insert into transport_routes (tenant_id, name, morning_time, evening_time) values ($1,$2,$3,$4) returning id', [x.p.tenantId, str(b.name, 'name', 1, 80), time(b.morningTime, 'morningTime'), time(b.eveningTime, 'eveningTime')])
      .catch((e) => { if (e.code === '23505') throw bad('A route with that name already exists'); throw e; });
    await x.audit('transport.route', 'route', r.rows[0].id);
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/transport/routes', [...STAFF], 'Routes with stop and rider counts', async ({ q, p }) => ({
    routes: (await q.query(`select r.id, r.name, to_char(r.morning_time, 'HH24:MI') as "morningTime", to_char(r.evening_time, 'HH24:MI') as "eveningTime", r.active,
      (select count(*)::int from transport_stops s where s.route_id = r.id) as stops, (select count(*)::int from transport_assignments a where a.route_id = r.id) as riders
      from transport_routes r where r.tenant_id = $1 order by r.name`, [p.tenantId])).rows }));
  // Changing a route's timings tells only the families whose child rides that route.
  k.secure('post', '/transport/routes/:id/change', [...STAFF], 'Change timings and tell only the affected families', async (x) => {
    const b = await x.body(), id = x.param('id');
    const r = await x.q.query(`update transport_routes set morning_time = coalesce($3, morning_time), evening_time = coalesce($4, evening_time) where id::text = $1 and tenant_id = $2 returning id`,
      [id, x.p.tenantId, time(b.morningTime, 'morningTime'), time(b.eveningTime, 'eveningTime')]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Route not found');
    const riders = (await x.q.query('select learner_id from transport_assignments where route_id = $1 and tenant_id = $2', [r.rows[0].id, x.p.tenantId])).rows;
    let queued = 0;
    for (const a of riders) queued += (await enqueueForGuardians(x.q, x.p.tenantId, a.learner_id, 'transport_change', `route:${r.rows[0].id}:${Date.now()}:${a.learner_id}`)).rowCount ?? 0;
    await x.audit('transport.route_change', 'route', r.rows[0].id, { riders: riders.length });
    return { notified: queued };
  });
  // Transport fee: one invoice per rider on the route, raised once per description so a repeat click cannot bill twice.
  k.secure('post', '/transport/routes/:id/fees', ['owner', 'registrar', 'finance'], 'Raise a transport fee invoice for every rider on a route', async (x) => {
    const b = await x.body(), amt = Number(b.amountMinor), desc = str(b.description ?? 'Transport fee', 'description', 2, 200);
    if (!Number.isInteger(amt) || amt <= 0) throw bad('amountMinor must be a positive whole number');
    const due = isoDay(b.dueDate, 'dueDate');
    const route = (await x.q.query('select id from transport_routes where id::text = $1 and tenant_id = $2', [uuid(x.param('id'), 'id'), x.p.tenantId])).rows[0];
    if (!route) throw new ApiError(404, 'not_found', 'Route not found');
    const cur = (await x.q.query('select currency from tenants where id = $1', [x.p.tenantId])).rows[0].currency;
    const riders = (await x.q.query(`select a.learner_id from transport_assignments a where a.route_id = $1 and a.tenant_id = $2
      and not exists (select 1 from invoices i where i.learner_id = a.learner_id and i.kind = 'transport' and i.description = $3 and not exists (select 1 from invoice_voids v where v.invoice_id = i.id))`, [route.id, x.p.tenantId, desc])).rows;
    for (const r of riders) await x.q.query(`insert into invoices (tenant_id, learner_id, number, kind, description, currency, amount_minor, due_date, created_by) values ($1,$2,$3,'transport',$4,$5,$6,$7,$8)`,
      [x.p.tenantId, r.learner_id, await nextNumber(x.q, x.p.tenantId, 'invoice', 'INV'), desc, cur, amt, due, x.p.userId]);
    await x.audit('transport.fees', 'route', route.id, { invoices: riders.length, amountMinor: amt });
    return x.c.json({ created: riders.length }, 201);
  });
  k.secure('post', '/transport/stops', [...STAFF], 'Add a stop to a route', async (x) => {
    const b = await x.body();
    const r = await x.q.query(`insert into transport_stops (tenant_id, route_id, name, seq, pickup_time) select $1, id, $3, $4, $5 from transport_routes where id = $2 and tenant_id = $1 returning id`,
      [x.p.tenantId, uuid(b.routeId, 'routeId'), str(b.name, 'name', 1, 120), int(b.seq, 'seq', 1, 200), time(b.pickupTime, 'pickupTime')]).catch((e) => { if (e.code === '23505') throw bad('That stop number is already used on this route'); throw e; });
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Route not found');
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/transport/stops', [...STAFF], 'Stops, in order', async (x) => ({
    stops: (await x.q.query(`select s.id, s.name, s.seq, to_char(s.pickup_time, 'HH24:MI') as "pickupTime", r.name as route from transport_stops s join transport_routes r on r.id = s.route_id where s.tenant_id = $1 and ($2::text is null or s.route_id::text = $2) order by r.name, s.seq`, [x.p.tenantId, x.qs('routeId') ?? null])).rows }));

  k.secure('post', '/transport/vehicles', [...STAFF], 'Add a vehicle', async (x) => {
    const b = await x.body();
    const r = await x.q.query('insert into vehicles (tenant_id, reg_no, capacity, route_id) values ($1,$2,$3,$4) returning id', [x.p.tenantId, str(b.regNo, 'regNo', 2, 20), int(b.capacity, 'capacity', 1, 200), b.routeId ? uuid(b.routeId, 'routeId') : null])
      .catch((e) => { if (e.code === '23505') throw bad('That registration is already on file'); throw e; });
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/transport/vehicles', [...STAFF], 'Vehicles with seats left', async ({ q, p }) => ({
    vehicles: (await q.query(`select v.id, v.reg_no as "regNo", v.capacity, r.name as route,
      case when v.route_id is null then null else v.capacity - (select count(*)::int from transport_assignments a where a.route_id = v.route_id) end as "seatsLeft"
      from vehicles v left join transport_routes r on r.id = v.route_id where v.tenant_id = $1 order by v.reg_no`, [p.tenantId])).rows }));
  k.secure('post', '/transport/vehicle-documents', [...STAFF], 'Record a vehicle document and its expiry', async (x) => {
    const b = await x.body();
    const r = await x.q.query(`insert into vehicle_documents (tenant_id, vehicle_id, kind, expires_on) select $1, id, $3, $4 from vehicles where id = $2 and tenant_id = $1 returning id`,
      [x.p.tenantId, uuid(b.vehicleId, 'vehicleId'), b.kind, isoDay(b.expiresOn, 'expiresOn')]).catch((e) => { if (e.code === '23514') throw bad('kind must be insurance, fitness, permit, pollution or other'); throw e; });
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Vehicle not found');
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('post', '/transport/drivers', [...STAFF], 'Add a driver', async (x) => {
    const b = await x.body();
    const r = await x.q.query('insert into drivers (tenant_id, name, phone, licence_no, licence_expires_on, vehicle_id) values ($1,$2,$3,$4,$5,$6) returning id',
      [x.p.tenantId, str(b.name, 'name', 2, 120), b.phone ? str(b.phone, 'phone', 5, 30) : null, b.licenceNo ? str(b.licenceNo, 'licenceNo', 3, 40) : null, b.licenceExpiresOn ? isoDay(b.licenceExpiresOn, 'licenceExpiresOn') : null, b.vehicleId ? uuid(b.vehicleId, 'vehicleId') : null]);
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  // Everything expiring in the next N days (default 30), or already expired.
  k.secure('get', '/transport/expiring', [...STAFF], 'Vehicle documents and driver licences expiring soon', async (x) => {
    const days = Math.min(365, Math.max(1, Number(x.qs('days') ?? 30) || 30));
    return { items: (await x.q.query(
      `select * from (
         select d.id, v.reg_no as subject, 'vehicle ' || d.kind as what, d.expires_on as "expiresOn" from vehicle_documents d join vehicles v on v.id = d.vehicle_id where d.tenant_id = $1
         union all select dr.id, dr.name, 'driving licence', dr.licence_expires_on from drivers dr where dr.tenant_id = $1 and dr.licence_expires_on is not null) e
       where e."expiresOn" <= (now() at time zone $2)::date + $3::int order by e."expiresOn"`, [x.p.tenantId, x.p.timezone, days])).rows };
  });

  k.secure('post', '/transport/assignments', [...STAFF], 'Put a learner on a route (and stop)', async (x) => {
    const b = await x.body(), t = x.p.tenantId;
    const route = (await x.q.query('select id from transport_routes where id::text = $1 and tenant_id = $2 and active', [uuid(b.routeId, 'routeId'), t])).rows[0];
    if (!route) throw new ApiError(404, 'not_found', 'Route not found');
    if (b.stopId && !(await x.q.query('select 1 from transport_stops where id::text = $1 and route_id = $2', [uuid(b.stopId, 'stopId'), route.id])).rowCount) throw bad('That stop is not on this route');
    const full = (await x.q.query(`select v.capacity - (select count(*) from transport_assignments a where a.route_id = v.route_id and a.learner_id <> $2) <= 0 as full from vehicles v where v.route_id = $1 and v.tenant_id = $3 order by v.capacity desc limit 1`, [route.id, uuid(b.learnerId, 'learnerId'), t])).rows[0];
    if (full?.full) throw new ApiError(409, 'full', 'The vehicle on this route has no seats left');
    const l = await x.q.query(`insert into transport_assignments (learner_id, tenant_id, route_id, stop_id) select id, $2, $3, $4 from learners where id = $1 and tenant_id = $2 and not archived
      on conflict (learner_id) do update set route_id = excluded.route_id, stop_id = excluded.stop_id`, [b.learnerId, t, route.id, b.stopId ?? null]);
    if (!l.rowCount) throw new ApiError(404, 'not_found', 'Learner not found');
    await x.audit('transport.assign', 'learner', b.learnerId as string, { routeId: route.id });
    return x.c.json({ ok: true }, 201);
  });
  k.secure('get', '/transport/assignments', [...STAFF], 'Who rides which route', async (x) => ({
    assignments: (await x.q.query(`select l.id as "learnerId", l.name as learner, r.name as route, s.name as stop from transport_assignments a join learners l on l.id = a.learner_id join transport_routes r on r.id = a.route_id left join transport_stops s on s.id = a.stop_id
      where a.tenant_id = $1 and ($2::text is null or a.route_id::text = $2) order by r.name, l.name limit 500`, [x.p.tenantId, x.qs('routeId') ?? null])).rows }));
  // Boarding attendance: one row per learner, day and direction; marking again corrects it.
  k.secure('post', '/transport/boarding', ['owner', 'registrar', 'teacher'], 'Mark who boarded (morning or evening)', async (x) => {
    const b = await x.body(), day = b.day ? isoDay(b.day, 'day') : todayIn(x.p.timezone);
    if (!['morning', 'evening'].includes(String(b.direction))) throw bad('direction must be morning or evening');
    const rows = Array.isArray(b.marks) ? b.marks : [];
    if (!rows.length || rows.length > 200) throw bad('marks must list 1 to 200 learners');
    let n = 0;
    for (const m of rows) n += (await x.q.query(`insert into boarding_events (tenant_id, learner_id, day, direction, boarded, recorded_by)
      select $1, a.learner_id, $3, $4, $5, $6 from transport_assignments a where a.learner_id::text = $2 and a.tenant_id = $1
      on conflict (learner_id, day, direction) do update set boarded = excluded.boarded, recorded_by = excluded.recorded_by`, [x.p.tenantId, uuid(m.learnerId, 'learnerId'), day, b.direction, m.boarded === true, x.p.userId])).rowCount ?? 0;
    return { saved: n };
  });
  k.secure('get', '/transport/boarding', [...STAFF], 'Boarding record for a day', async (x) => ({
    boarding: (await x.q.query(`select l.name as learner, e.direction, e.boarded from boarding_events e join learners l on l.id = e.learner_id where e.tenant_id = $1 and e.day = $2 order by l.name, e.direction`, [x.p.tenantId, isoDay(x.qs('day') ?? todayIn(x.p.timezone), 'day')])).rows }));
}
