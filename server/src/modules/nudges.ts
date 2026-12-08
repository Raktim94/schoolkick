import type { Db } from '../db.ts';
import { enterTenant } from '../db.ts';
import { enqueueForUsers } from '../notify.ts';
import { audit } from '../fees/payments.ts';

/** School-local {hour, weekday, date} for a tenant timezone and a moment in time. */
export function localClock(tz: string, now: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', hour12: false, weekday: 'short' }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now);
  return { hour, weekday, date };
}

/**
 * Once per school day, after 10:00 on a school day (Mon-Fri, school time): tell each class teacher whose class has
 * learners but no attendance recorded yet today. Only switched-on schools; sent through the normal queue.
 */
export async function runAttendanceNudges(db: Db, now = new Date()): Promise<number> {
  const c = await db.connect();
  let schools = 0;
  try {
    const { rows } = await c.query('select id, timezone from tenants where auto_attendance_nudge');
    for (const t of rows as { id: string; timezone: string }[]) {
      try {
        const { hour, weekday, date } = localClock(t.timezone, now);
        if (hour < 10 || weekday === 'Sat' || weekday === 'Sun') continue;
        await c.query('begin');
        try {
          const locked = (await c.query(`select pg_try_advisory_xact_lock(hashtext('attnudge:' || $1)) as ok`, [t.id])).rows[0].ok;
          const sent = (await c.query('select attendance_nudge_sent_on::text as d from tenants where id = $1', [t.id])).rows[0]?.d;
          if (locked && sent !== date) {
            await enterTenant(c, t.id);
            const missing = (await c.query(
              `select ct.user_id, cl.id as class_id from classes cl
                 join class_teachers ct on ct.class_id = cl.id
                where cl.tenant_id = $1
                  and exists (select 1 from enrollments e where e.class_id = cl.id)
                  and not exists (select 1 from attendance_events a where a.class_id = cl.id and a.day = $2)`, [t.id, date])).rows as { user_id: string; class_id: string }[];
            let queued = 0;
            for (const m of missing) queued += (await enqueueForUsers(c, t.id, [m.user_id], 'attendance_missing', `attmiss:${m.class_id}:${date}`)).rowCount ?? 0;
            await c.query('update tenants set attendance_nudge_sent_on = $2 where id = $1', [t.id, date]);
            await audit(c, t.id, null, 'notification.attendance_nudge', 'tenant', t.id, { classes: missing.length, queued });
            schools++;
          }
          await c.query('commit');
        } catch (e) { await c.query('rollback').catch(() => {}); throw e; }
      } catch (e) {
        console.error(JSON.stringify({ level: 'error', msg: 'attendance nudge failed for a school', tenant: t.id, err: String((e as Error).message).slice(0, 200) }));
      }
    }
  } finally { c.release(); }
  return schools;
}
