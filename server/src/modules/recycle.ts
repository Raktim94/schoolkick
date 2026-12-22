import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import type { Db } from '../db.ts';
import { str, uuid } from '../validate.ts';

/**
 * What can be put back, and which tables make up one item (parents first). Table names come only from this list, never from a request.
 * `replace` kinds stand for a whole table's worth of rows (the grading scale), so a restore swaps the current rows for the saved ones.
 */
export const KINDS = {
  event: { tables: ['school_events', 'event_rsvps'], title: 'Event' },
  saved_report: { tables: ['saved_reports'], title: 'Saved report' },
  exam_session: { tables: ['exam_sessions', 'exam_seats', 'exam_invigilators'], title: 'Exam session' },
  grade_scale: { tables: ['grade_scale'], title: 'Grading scale', replace: true },
  enrollments: { tables: ['enrollments'], title: 'Class places' },
  homework: { tables: ['homework', 'homework_status'], title: 'Homework' },
  announcement: { tables: ['announcements'], title: 'Draft notice' },
} as const;
export type Kind = keyof typeof KINDS;

/**
 * Take a snapshot of the rows about to go. `where` names, per table, the column that ties its rows to the thing being removed.
 * Call this before the delete, in the same transaction, and spread the result into the response: `recycleId` is how the screen offers Undo,
 * `recycled` is what it tells the person was removed.
 */
export async function stash(x: Ctx, kind: Kind, label: string, where: Record<string, { col: string; val: unknown }>): Promise<{ recycleId: string; recycled: string }> {
  const payload: Record<string, unknown> = {};
  for (const table of KINDS[kind].tables) {
    const w = where[table]; if (!w) throw new Error(`recycle: no filter for ${table}`);
    payload[table] = (await x.q.query(`select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) as rows from ${table} t where ${w.col} = $1`, [w.val])).rows[0].rows;
  }
  const r = await x.q.query('insert into recycle_items (tenant_id, kind, label, payload, deleted_by) values ($1,$2,$3,$4,$5) returning id', [x.p.tenantId, kind, label.slice(0, 200), JSON.stringify(payload), x.p.userId]);
  return { recycleId: r.rows[0].id as string, recycled: label.slice(0, 200) };
}

export function recycleModule(k: Kernel) {
  const load = async (x: Ctx, id: string) => {
    const row = (await x.q.query('select id, kind, label, payload, deleted_by as "deletedBy" from recycle_items where id::text = $1 and tenant_id = $2', [id, x.p.tenantId])).rows[0];
    if (!row) throw new ApiError(404, 'not_found', 'Nothing to restore: it was already put back, or removed for good');
    return row as { id: string; kind: Kind; label: string; payload: Record<string, unknown[]>; deletedBy: string };
  };

  k.secure('get', '/recycle', ['owner'], 'The recycle bin: what was removed, by whom and when, until it is purged after 30 days', async (x) => ({
    items: (await x.q.query(`select r.id, r.kind, r.label, u.name as "deletedBy", r.deleted_at as "deletedAt", r.purge_after as "purgeAfter" from recycle_items r join users u on u.id = r.deleted_by where r.tenant_id = $1 order by r.deleted_at desc limit 500`, [x.p.tenantId])).rows,
  }));

  // Undo: the person who removed it, or the owner, can put it back exactly as it was.
  k.secure('post', '/recycle/:id/restore', ['owner', 'registrar', 'finance', 'teacher'], 'Put a removed item back exactly as it was (the person who removed it, or the owner)', async (x) => {
    const item = await load(x, uuid(x.param('id'), 'id'));
    if (item.deletedBy !== x.p.userId && !x.p.roles.includes('owner')) throw new ApiError(403, 'forbidden', 'Only the person who removed this, or the owner, can put it back');
    const def = KINDS[item.kind];
    await x.q.query('savepoint restore');
    try {
      for (const table of def.tables) {
        if ('replace' in def && def.replace) await x.q.query(`delete from ${table} where tenant_id = $1`, [x.p.tenantId]);
        const rows = item.payload[table] ?? [];
        if (!rows.length) continue;
        // Generated columns (such as a seat's time range) are recomputed, not inserted.
        const cols = (await x.q.query(`select attname from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = '' order by attnum`, [table])).rows.map((r) => `"${r.attname}"`).join(', ');
        await x.q.query(`insert into ${table} (${cols}) select ${cols} from jsonb_populate_recordset(null::${table}, $1::jsonb)`, [JSON.stringify(rows)]);
      }
    } catch (e: any) {
      await x.q.query('rollback to savepoint restore');
      if (e?.code === '23505' || e?.code === '23P01') throw new ApiError(409, 'cannot_restore', 'Something with the same name or place already exists now, so this cannot be put back. Rename or remove that first.');
      if (e?.code === '23503') throw new ApiError(409, 'cannot_restore', 'Something it belongs to has been removed since (a class, a learner or a subject), so this cannot be put back.');
      throw e;
    }
    await x.q.query('delete from recycle_items where id = $1', [item.id]);
    await x.audit('recycle.restore', item.kind, item.id, { label: item.label });
    return { restored: true, kind: item.kind };
  });

  // Hard delete is the owner's, with the name typed, and recorded.
  k.secure('post', '/recycle/:id/purge', ['owner'], 'Delete a recycled item for good. Type its name to confirm', async (x) => {
    const item = await load(x, uuid(x.param('id'), 'id'));
    if (str((await x.body()).confirm, 'confirm', 1, 200) !== item.label) throw new ApiError(400, 'invalid_request', 'Type the name exactly as shown to delete it for good');
    await x.q.query('delete from recycle_items where id = $1', [item.id]);
    await x.audit('recycle.purge', item.kind, item.id, { label: item.label });
    return { purged: true };
  });
}

/** Retention: items past their purge date are removed. Returns how many. Run daily. */
export async function purgeExpiredRecycle(db: Db): Promise<number> {
  return (await db.query('delete from recycle_items where purge_after < now()')).rowCount ?? 0;
}
