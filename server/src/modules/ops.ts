import type { Kernel } from '../kernel.ts';
import { bad, str } from '../validate.ts';

const KINDS = ['backup', 'restore_drill', 'export'];
const STALE_DAYS = { backup: 2, restore_drill: 100 } as const;

export function opsModule(k: Kernel) {
  k.secure('post', '/ops/runs', ['owner'], 'Record a backup, restore drill or export run (append-only)', async ({ q, p, body, audit, c }) => {
    const b = await body(), kind = String(b.kind), outcome = String(b.outcome);
    if (!KINDS.includes(kind)) throw bad('kind must be backup, restore_drill or export');
    if (outcome !== 'ok' && outcome !== 'failed') throw bad('outcome must be ok or failed');
    const dur = b.durationSeconds === undefined ? null : Number(b.durationSeconds);
    if (dur !== null && (!Number.isInteger(dur) || dur < 0 || dur > 604800)) throw bad('durationSeconds must be a whole number of seconds');
    const r = await q.query('insert into ops_runs (tenant_id, kind, outcome, duration_seconds, note, actor_id) values ($1,$2,$3,$4,$5,$6) returning id', [p.tenantId, kind, outcome, dur, b.note ? str(b.note, 'note', 1, 300) : null, p.userId]);
    await audit('ops.run', 'ops_run', String(r.rows[0].id), { kind, outcome });
    return c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/ops/runs', ['owner'], 'Backup and restore-drill log with what is overdue', async ({ q, p }) => {
    const runs = (await q.query(`select r.id, r.kind, r.outcome, r.duration_seconds as "durationSeconds", r.note, r.created_at as "at", u.name as actor from ops_runs r join users u on u.id = r.actor_id where r.tenant_id = $1 order by r.id desc limit 100`, [p.tenantId])).rows;
    const last = async (kind: 'backup' | 'restore_drill') => (await q.query(`select created_at as "at", (now() - created_at > make_interval(days => $3)) as stale from ops_runs where tenant_id = $1 and kind = $2 and outcome = 'ok' order by id desc limit 1`, [p.tenantId, kind, STALE_DAYS[kind]])).rows[0] ?? null;
    const [backup, drill] = [await last('backup'), await last('restore_drill')];
    return { runs, backup: { lastOk: backup?.at ?? null, overdue: !backup || backup.stale, staleAfterDays: STALE_DAYS.backup }, restoreDrill: { lastOk: drill?.at ?? null, overdue: !drill || drill.stale, staleAfterDays: STALE_DAYS.restore_drill } };
  });
}
