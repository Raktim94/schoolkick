import { ApiError } from '../kernel.ts';
import type { Kernel } from '../kernel.ts';
import { bad, isoDay, str, uuid } from '../validate.ts';

const STAFF = ['owner', 'registrar'] as const;
const dupe = (m: string) => (e: any) => { if (e.code === '23505') throw bad(m); throw e; };

export function inventoryModule(k: Kernel) {
  k.secure('post', '/inventory/items', [...STAFF], 'Add a stock item', async (x) => {
    const b = await x.body(), lvl = Number(b.reorderLevel ?? 0);
    if (!Number.isInteger(lvl) || lvl < 0) throw bad('reorderLevel must be 0 or more');
    return x.c.json({ id: (await x.q.query('insert into inv_items (tenant_id, name, unit, reorder_level) values ($1,$2,$3,$4) returning id', [x.p.tenantId, str(b.name, 'name', 1, 120), b.unit ? str(b.unit, 'unit', 1, 20) : 'each', lvl]).catch(dupe('That item already exists'))).rows[0].id }, 201);
  });
  k.secure('post', '/inventory/moves', [...STAFF], 'Stock in (positive) or out (negative); stock can never go below zero', async (x) => {
    const b = await x.body(), qty = Number(b.qty);
    if (!Number.isInteger(qty) || qty === 0 || Math.abs(qty) > 1_000_000) throw bad('qty must be a non-zero whole number');
    const item = (await x.q.query('select id from inv_items where id::text = $1 and tenant_id = $2 for update', [uuid(b.itemId, 'itemId'), x.p.tenantId])).rows[0];
    if (!item) throw new ApiError(404, 'not_found', 'Item not found');
    const have = (await x.q.query('select coalesce(sum(qty),0)::int n from inv_moves where item_id = $1', [item.id])).rows[0].n;
    if (have + qty < 0) throw new ApiError(409, 'insufficient', `Only ${have} in stock`);
    await x.q.query('insert into inv_moves (tenant_id, item_id, qty, reason, actor_id) values ($1,$2,$3,$4,$5)', [x.p.tenantId, item.id, qty, str(b.reason, 'reason', 2, 200), x.p.userId]);
    return { onHand: have + qty };
  });
  k.secure('get', '/inventory/items', [...STAFF], 'Items with stock on hand and a low-stock flag', async ({ q, p }) => ({
    items: (await q.query(`select i.id, i.name, i.unit, i.reorder_level as "reorderLevel", coalesce(s.n,0)::int as "onHand", coalesce(s.n,0) <= i.reorder_level as low from inv_items i
      left join (select item_id, sum(qty) n from inv_moves group by item_id) s on s.item_id = i.id where i.tenant_id = $1 order by i.name`, [p.tenantId])).rows }));

  k.secure('post', '/inventory/vendors', [...STAFF], 'Add a vendor', async (x) => {
    const b = await x.body();
    return x.c.json({ id: (await x.q.query('insert into vendors (tenant_id, name, phone) values ($1,$2,$3) returning id', [x.p.tenantId, str(b.name, 'name', 2, 120), b.phone ? str(b.phone, 'phone', 5, 30) : null]).catch(dupe('That vendor already exists'))).rows[0].id }, 201);
  });
  k.secure('get', '/inventory/vendors', [...STAFF], 'Vendors', async ({ q, p }) => ({ vendors: (await q.query('select id, name, phone from vendors where tenant_id = $1 order by name', [p.tenantId])).rows }));

  k.secure('post', '/inventory/assets', [...STAFF], 'Register an asset', async (x) => {
    const b = await x.body();
    return x.c.json({ id: (await x.q.query('insert into assets (tenant_id, tag, name, assigned_to, location) values ($1,$2,$3,$4,$5) returning id', [x.p.tenantId, str(b.tag, 'tag', 1, 40), str(b.name, 'name', 1, 120), b.assignedTo ? str(b.assignedTo, 'assignedTo', 1, 120) : null, b.location ? str(b.location, 'location', 1, 120) : null]).catch(dupe('That asset tag is already used'))).rows[0].id }, 201);
  });
  k.secure('post', '/inventory/assets/:id/assign', [...STAFF], 'Assign or move an asset', async (x) => {
    const b = await x.body();
    if (!(await x.q.query('update assets set assigned_to = $3, location = coalesce($4, location) where id::text = $1 and tenant_id = $2 returning id', [x.param('id'), x.p.tenantId, str(b.assignedTo, 'assignedTo', 1, 120), b.location ? str(b.location, 'location', 1, 120) : null])).rowCount) throw new ApiError(404, 'not_found', 'Asset not found');
    await x.audit('asset.assign', 'asset', x.param('id'), { to: b.assignedTo });
    return { ok: true };
  });
  k.secure('post', '/inventory/assets/:id/maintenance', [...STAFF], 'Log maintenance; status can be set to in_repair, in_use or retired', async (x) => {
    const b = await x.body(), st = b.status ? String(b.status) : null;
    if (st && !['in_use', 'in_repair', 'retired'].includes(st)) throw bad('status must be in_use, in_repair or retired');
    const a = (await x.q.query('select id from assets where id::text = $1 and tenant_id = $2', [x.param('id'), x.p.tenantId])).rows[0];
    if (!a) throw new ApiError(404, 'not_found', 'Asset not found');
    await x.q.query('insert into asset_maintenance (tenant_id, asset_id, done_on, note, cost_minor, actor_id) values ($1,$2,$3,$4,$5,$6)', [x.p.tenantId, a.id, isoDay(b.doneOn, 'doneOn'), str(b.note, 'note', 2, 300), Number(b.costMinor ?? 0) || 0, x.p.userId]);
    if (st) await x.q.query('update assets set status = $2 where id = $1', [a.id, st]);
    return x.c.json({ ok: true }, 201);
  });
  k.secure('get', '/inventory/assets', [...STAFF], 'Asset register', async ({ q, p }) => ({
    assets: (await q.query(`select a.id, a.tag, a.name, a.assigned_to as "assignedTo", a.location, a.status, (select max(done_on)::text from asset_maintenance m where m.asset_id = a.id) as "lastService" from assets a where a.tenant_id = $1 order by a.tag`, [p.tenantId])).rows }));

  // ---- purchasing: requested by one person, decided by a different owner ----
  k.secure('post', '/inventory/purchase-requests', [...STAFF], 'Request a purchase', async (x) => {
    const b = await x.body(), qty = Number(b.qty), est = Number(b.estCostMinor);
    if (!Number.isInteger(qty) || qty < 1 || !Number.isInteger(est) || est < 0) throw bad('qty must be 1 or more and estCostMinor 0 or more');
    return x.c.json({ id: (await x.q.query('insert into purchase_requests (tenant_id, description, qty, est_cost_minor, vendor_id, requested_by) values ($1,$2,$3,$4,$5,$6) returning id', [x.p.tenantId, str(b.description, 'description', 3, 300), qty, est, b.vendorId ? uuid(b.vendorId, 'vendorId') : null, x.p.userId])).rows[0].id }, 201);
  });
  k.secure('post', '/inventory/purchase-requests/:id/decide', ['owner'], 'Approve or reject (not your own request)', async (x) => {
    const b = await x.body();
    if (!['approve', 'reject'].includes(String(b.decision))) throw bad('decision must be approve or reject');
    const r = (await x.q.query(`select requested_by, status from purchase_requests where id::text = $1 and tenant_id = $2 for update`, [x.param('id'), x.p.tenantId])).rows[0];
    if (!r) throw new ApiError(404, 'not_found', 'Request not found');
    if (r.status !== 'pending') throw new ApiError(409, 'decided', 'Already decided');
    if (r.requested_by === x.p.userId) throw new ApiError(403, 'forbidden', 'A different administrator must decide a request you made');
    await x.q.query(`update purchase_requests set status = $2, decided_by = $3, decided_at = now() where id::text = $1`, [x.param('id'), b.decision === 'approve' ? 'approved' : 'rejected', x.p.userId]);
    await x.audit('purchase.decide', 'purchase_request', x.param('id'), { decision: b.decision });
    return { status: b.decision === 'approve' ? 'approved' : 'rejected' };
  });
  k.secure('post', '/inventory/purchase-requests/:id/advance', [...STAFF], 'Mark an approved request ordered, then received', async (x) => {
    const r = (await x.q.query(`update purchase_requests set status = case status when 'approved' then 'ordered' when 'ordered' then 'received' end where id::text = $1 and tenant_id = $2 and status in ('approved','ordered') returning status`, [x.param('id'), x.p.tenantId])).rows[0];
    if (!r) throw new ApiError(409, 'not_advanceable', 'Only approved or ordered requests can move on');
    return { status: r.status };
  });
  k.secure('get', '/inventory/purchase-requests', [...STAFF], 'Purchase requests', async ({ q, p }) => ({
    requests: (await q.query(`select r.id, r.description, r.qty, r.est_cost_minor::float8 as "estCostMinor", v.name as vendor, r.status, r.created_at as "createdAt" from purchase_requests r left join vendors v on v.id = r.vendor_id where r.tenant_id = $1 order by r.created_at desc limit 200`, [p.tenantId])).rows }));
}
