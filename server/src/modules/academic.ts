import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, isoDay, str, todayIn, uuid } from '../validate.ts';

type Plan = { classes: { fromClassId: string; fromName: string; toClassId: string | null; toName: string | null; learners: { promote: number; retain: number; graduate: number } }[]; totals: { promote: number; retain: number; graduate: number; skipped: number }; problems: string[]; moves: { learnerId: string; toClassId: string }[] };

export function academicModule(k: Kernel) {
  const yearOf = async (q: Ctx['q'], tenantId: string, id: string) => {
    const r = (await q.query('select id, name, starts_on::text as "startsOn", ends_on::text as "endsOn", status from academic_years where id::text = $1 and tenant_id = $2', [id, tenantId])).rows[0];
    if (!r) throw new ApiError(404, 'not_found', 'Academic year not found');
    return r as { id: string; name: string; startsOn: string; endsOn: string; status: string };
  };

  k.secure('get', '/academic/years', ['owner', 'registrar', 'teacher', 'finance'], 'Academic years with terms and holidays', async ({ q, p }) => {
    const years = (await q.query(`select id, name, starts_on::text as "startsOn", ends_on::text as "endsOn", status from academic_years where tenant_id = $1 order by starts_on desc`, [p.tenantId])).rows;
    const terms = (await q.query(`select id, year_id as "yearId", name, starts_on::text as "startsOn", ends_on::text as "endsOn" from terms where tenant_id = $1 order by starts_on`, [p.tenantId])).rows;
    const holidays = (await q.query(`select id, year_id as "yearId", day::text, name from holidays where tenant_id = $1 order by day`, [p.tenantId])).rows;
    const today = todayIn(p.timezone);
    return { today, years: years.map((y) => ({ ...y, current: y.startsOn <= today && today <= y.endsOn && y.status === 'active', terms: terms.filter((t) => t.yearId === y.id), holidays: holidays.filter((h) => h.yearId === y.id) })) };
  });

  k.secure('post', '/academic/years', ['owner', 'registrar'], 'Plan a new academic year', async ({ q, p, body, audit, c }) => {
    const b = await body(), startsOn = isoDay(b.startsOn, 'startsOn'), endsOn = isoDay(b.endsOn, 'endsOn');
    if (endsOn <= startsOn) throw bad('endsOn must be after startsOn');
    const r = await q.query('insert into academic_years (tenant_id, name, starts_on, ends_on) values ($1,$2,$3,$4) returning id', [p.tenantId, str(b.name, 'name', 1, 60), startsOn, endsOn]);
    await audit('year.create', 'academic_year', r.rows[0].id);
    return c.json({ id: r.rows[0].id }, 201);
  });

  k.secure('post', '/academic/years/:id/terms', ['owner', 'registrar'], 'Add a term inside a year', async ({ q, p, body, audit, param, c }) => {
    const y = await yearOf(q, p.tenantId, param('id')), b = await body(), startsOn = isoDay(b.startsOn, 'startsOn'), endsOn = isoDay(b.endsOn, 'endsOn');
    if (y.status === 'archived') throw new ApiError(409, 'archived', 'This year is archived and read-only');
    if (endsOn < startsOn || startsOn < y.startsOn || endsOn > y.endsOn) throw bad(`A term must sit inside ${y.name} (${y.startsOn} to ${y.endsOn})`);
    const overlap = await q.query('select name from terms where year_id = $1 and starts_on <= $3 and ends_on >= $2', [y.id, startsOn, endsOn]);
    if (overlap.rowCount) throw new ApiError(409, 'overlap', `Overlaps the term ${overlap.rows[0].name}`);
    const r = await q.query('insert into terms (tenant_id, year_id, name, starts_on, ends_on) values ($1,$2,$3,$4,$5) returning id', [p.tenantId, y.id, str(b.name, 'name', 1, 60), startsOn, endsOn]);
    await audit('term.create', 'term', r.rows[0].id);
    return c.json({ id: r.rows[0].id }, 201);
  });

  k.secure('post', '/academic/years/:id/holidays', ['owner', 'registrar'], 'Add a holiday inside a year', async ({ q, p, body, audit, param, c }) => {
    const y = await yearOf(q, p.tenantId, param('id')), b = await body(), day = isoDay(b.day, 'day');
    if (y.status === 'archived') throw new ApiError(409, 'archived', 'This year is archived and read-only');
    if (day < y.startsOn || day > y.endsOn) throw bad('A holiday must fall inside the year');
    const r = await q.query('insert into holidays (tenant_id, year_id, day, name) values ($1,$2,$3,$4) on conflict do nothing returning id', [p.tenantId, y.id, day, str(b.name, 'name', 1, 120)]);
    if (!r.rowCount) throw new ApiError(409, 'duplicate', 'That day is already a holiday');
    await audit('holiday.create', 'holiday', r.rows[0].id);
    return c.json({ id: r.rows[0].id }, 201);
  });

  k.secure('post', '/academic/years/:id/status', ['owner'], 'Activate or archive a year (one active year at a time)', async ({ q, p, body, audit, param }) => {
    const y = await yearOf(q, p.tenantId, param('id')), to = (await body()).status;
    if (to !== 'active' && to !== 'archived') throw bad('status must be active or archived');
    if (y.status === 'archived') throw new ApiError(409, 'archived', 'An archived year cannot be reopened');
    if (to === 'active') {
      const other = (await q.query(`select name from academic_years where tenant_id = $1 and status = 'active' and id <> $2`, [p.tenantId, y.id])).rows[0];
      if (other) throw new ApiError(409, 'active_exists', `${other.name} is still active. Archive it first (after the rollover).`);
    }
    await q.query('update academic_years set status = $2 where id = $1', [y.id, to]);
    if (to === 'active') await q.query('update classes set year_id = $2 where tenant_id = $1 and year_id is null', [p.tenantId, y.id]);
    await audit(`year.${to}`, 'academic_year', y.id);
    return { ok: true };
  });

  k.secure('post', '/classes/:id/year', ['owner', 'registrar'], 'Assign a class to an academic year', async ({ q, p, body, audit, param }) => {
    const y = await yearOf(q, p.tenantId, String((await body()).yearId));
    if (y.status === 'archived') throw new ApiError(409, 'archived', 'This year is archived and read-only');
    const r = await q.query('update classes set year_id = $3 where id::text = $1 and tenant_id = $2 returning id', [param('id'), p.tenantId, y.id]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Class not found');
    await audit('class.set_year', 'class', r.rows[0].id, { yearId: y.id });
    return { ok: true };
  });

  k.secure('post', '/academic/years/:id/classes', ['owner', 'registrar'], 'Fill a year with classes: copy the names and teachers of another year, or take in the classes that have no year', async ({ q, p, body, audit, param }) => {
    const y = await yearOf(q, p.tenantId, param('id')), b = await body();
    if (y.status === 'archived') throw new ApiError(409, 'archived', 'This year is archived and read-only');
    let added = 0;
    if (b.copyFrom) {
      const from = await yearOf(q, p.tenantId, String(b.copyFrom));
      const have = new Set((await q.query("select lower(name) || ':' || coalesce(campus_id::text, '') n from classes where year_id = $1", [y.id])).rows.map((r) => r.n as string));
      for (const c of (await q.query('select id, name, campus_id from classes where tenant_id = $1 and year_id = $2 order by name', [p.tenantId, from.id])).rows) {
        if (have.has(`${(c.name as string).toLowerCase()}:${c.campus_id ?? ''}`)) continue;
        const made = (await q.query('insert into classes (tenant_id, name, year_id, campus_id) values ($1,$2,$3,$4) returning id', [p.tenantId, c.name, y.id, c.campus_id])).rows[0].id;
        await q.query('insert into class_teachers (tenant_id, class_id, user_id) select tenant_id, $2, user_id from class_teachers where class_id = $1', [c.id, made]);
        added++;
      }
    } else added = (await q.query('update classes set year_id = $2 where tenant_id = $1 and year_id is null', [p.tenantId, y.id])).rowCount ?? 0;
    await audit('year.classes', 'academic_year', y.id, { added });
    return { added };
  });

  /** Work out what a rollover would do without changing anything. */
  async function plan(q: Ctx['q'], tenantId: string, b: Record<string, unknown>): Promise<{ plan: Plan; graduates: string[]; from: { id: string; status: string }; to: { id: string; status: string; name: string } }> {
    const from = await yearOf(q, tenantId, String(b.fromYearId)), to = await yearOf(q, tenantId, String(b.toYearId));
    const problems: string[] = [];
    if (from.id === to.id) problems.push('From and to year must differ');
    if (to.status === 'archived') problems.push(`${to.name} is archived`);
    const maps = new Map<string, string | null>();
    for (const m of Array.isArray(b.mappings) ? b.mappings : []) maps.set(uuid(m.fromClassId, 'fromClassId'), m.toClassId ? uuid(m.toClassId, 'toClassId') : null);
    const overrides = new Map<string, { action: string; toClassId?: string }>();
    for (const o of Array.isArray(b.overrides) ? b.overrides : []) {
      if (!['promote', 'retain', 'graduate'].includes(o.action)) throw bad('override action must be promote, retain or graduate');
      overrides.set(uuid(o.learnerId, 'learnerId'), { action: o.action, toClassId: o.toClassId ? uuid(o.toClassId, 'toClassId') : undefined });
    }
    const fromClasses = (await q.query('select id, name from classes where tenant_id = $1 and year_id = $2 order by name', [tenantId, from.id])).rows;
    const toClasses = new Map((await q.query('select id, name from classes where tenant_id = $1 and year_id = $2', [tenantId, to.id])).rows.map((r) => [r.id, r.name as string]));
    const classes: Plan['classes'] = [], moves: Plan['moves'] = [], graduates: string[] = [];
    const totals = { promote: 0, retain: 0, graduate: 0, skipped: 0 };
    for (const fc of fromClasses) {
      const target = maps.has(fc.id) ? maps.get(fc.id)! : undefined;
      if (target === undefined) { problems.push(`${fc.name} has no mapping: choose a class in ${to.name} or mark it as graduating`); continue; }
      if (target && !toClasses.has(target)) { problems.push(`${fc.name} maps to a class that is not in ${to.name}`); continue; }
      const learners = (await q.query(`select e.learner_id as id from enrollments e join learners l on l.id = e.learner_id where e.class_id = $1 and not l.archived`, [fc.id])).rows;
      const row = { fromClassId: fc.id, fromName: fc.name as string, toClassId: target, toName: target ? toClasses.get(target)! : null, learners: { promote: 0, retain: 0, graduate: 0 } };
      for (const l of learners) {
        const o = overrides.get(l.id);
        const action = o?.action ?? (target ? 'promote' : 'graduate');
        if (action === 'graduate') { row.learners.graduate++; totals.graduate++; graduates.push(l.id); continue; }
        const dest = action === 'retain' ? (o?.toClassId ?? target) : (o?.toClassId ?? target);
        if (!dest || !toClasses.has(dest)) { problems.push(`Learner ${l.id}: ${action} needs a destination class in ${to.name}`); totals.skipped++; continue; }
        row.learners[action as 'promote' | 'retain']++; totals[action as 'promote' | 'retain']++;
        moves.push({ learnerId: l.id, toClassId: dest });
      }
      classes.push(row);
    }
    return { plan: { classes, totals, problems, moves }, graduates, from, to };
  }
  const publicPlan = ({ moves: _m, ...rest }: Plan) => rest;

  k.secure('post', '/academic/rollover/preview', ['owner', 'registrar'], 'Preview a year rollover (changes nothing)', async ({ q, p, body }) => {
    const { plan: pl } = await plan(q, p.tenantId, await body());
    return { ...publicPlan(pl), canCommit: pl.problems.length === 0 };
  });

  k.secure('post', '/academic/rollover/commit', ['owner'], 'Commit a rollover atomically; repeating the same idempotencyKey returns the first result', async ({ q, p, body, audit, c }) => {
    const b = await body(), key = str(b.idempotencyKey, 'idempotencyKey', 8, 80);
    const prior = (await q.query('select summary from rollovers where tenant_id = $1 and idempotency_key = $2', [p.tenantId, key])).rows[0];
    if (prior) return { ...prior.summary, repeated: true };
    const { plan: pl, graduates, from, to } = await plan(q, p.tenantId, b);
    if (pl.problems.length) throw new ApiError(400, 'invalid_request', `Fix these first: ${pl.problems.slice(0, 5).join('; ')}`);
    const done = await q.query('select 1 from rollovers where from_year_id = $1 and to_year_id = $2', [from.id, to.id]);
    if (done.rowCount) throw new ApiError(409, 'already_rolled', 'These two years have already been rolled over');
    // Everything below runs in the request's single transaction: any failure rolls the whole rollover back.
    let enrolled = 0;
    for (const m of pl.moves) enrolled += (await q.query('insert into enrollments (tenant_id, class_id, learner_id) values ($1,$2,$3) on conflict do nothing', [p.tenantId, m.toClassId, m.learnerId])).rowCount ?? 0;
    // Graduating means leaving: off registers and new fee runs, listed with those who left, history and unpaid fees kept.
    const fromName = (await q.query('select name from academic_years where id = $1', [from.id])).rows[0].name as string;
    await q.query('update learners set archived = true, left_on = $3, left_reason = $4 where tenant_id = $1 and id = any($2)', [p.tenantId, graduates, todayIn(p.timezone), `Graduated (${fromName})`]);
    const accounts = (await q.query('update learner_accounts set revoked_at = now(), revoked_by = $2 where learner_id = any($1) and revoked_at is null returning user_id', [graduates, p.userId])).rows.map((r) => r.user_id);
    await q.query('update users set active = false where id = any($1)', [accounts]);
    await q.query('delete from sessions where user_id = any($1)', [accounts]);
    const summary = { fromYearId: from.id, toYearId: to.id, totals: pl.totals, enrolled };
    await q.query('insert into rollovers (tenant_id, from_year_id, to_year_id, idempotency_key, summary, created_by) values ($1,$2,$3,$4,$5,$6)', [p.tenantId, from.id, to.id, key, summary, p.userId]);
    await audit('year.rollover', 'academic_year', to.id, summary);
    return c.json(summary, 201);
  });
}
