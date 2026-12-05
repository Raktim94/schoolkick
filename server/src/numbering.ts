import type { Tx } from './db.ts';

/** Next gapless number for a per-institution counter (INV-000001). Takes a row lock, so concurrent requests queue instead of colliding. */
export async function nextNumber(q: Tx, tenantId: string, name: string, prefix: string) {
  const r = await q.query(
    `insert into counters (tenant_id, name, value) values ($1,$2,1) on conflict (tenant_id, name) do update set value = counters.value + 1 returning value`, [tenantId, name]);
  return `${prefix}-${String(r.rows[0].value).padStart(6, '0')}`;
}
