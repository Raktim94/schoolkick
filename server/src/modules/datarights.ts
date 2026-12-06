import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, str, uuid } from '../validate.ts';

const ADMIN = ['owner', 'registrar'] as const;
const TYPES = ['notifications', 'visitors', 'financial'] as const;

export function dataRightsModule(k: Kernel) {
  const learnerOf = async (x: Ctx, id: string) => {
    const l = (await x.q.query('select id, name, external_id as "externalId", archived, created_at as "createdAt" from learners where id::text = $1 and tenant_id = $2', [id, x.p.tenantId])).rows[0];
    if (!l) throw new ApiError(404, 'not_found', 'Learner not found');
    return l;
  };

  // ---------- retention rules and erase runs ----------
  k.secure('get', '/data-rights/retention', [...ADMIN], 'Retention rules and recent erase runs', async ({ q, p }) => ({
    rules: (await q.query('select data_type as "dataType", keep_days as "keepDays", updated_at as "updatedAt" from retention_rules where tenant_id = $1 order by data_type', [p.tenantId])).rows,
    runs: (await q.query('select id, dry_run as "dryRun", counts, created_at as "createdAt" from erase_runs where tenant_id = $1 order by created_at desc limit 20', [p.tenantId])).rows,
    note: 'Financial records are never erased by a job; their period is the legal minimum you must keep them for.',
  }));
  k.secure('put', '/data-rights/retention', ['owner'], 'Set how long a kind of data is kept (30 days to 100 years)', async (x) => {
    const b = await x.body();
    if (!TYPES.includes(b.dataType as never)) throw bad(`dataType must be one of ${TYPES.join(', ')}`);
    const days = Number(b.keepDays);
    if (!Number.isInteger(days) || days < 30 || days > 36500) throw bad('keepDays must be a whole number from 30 to 36500');
    await x.q.query(`insert into retention_rules (tenant_id, data_type, keep_days) values ($1,$2,$3)
                     on conflict (tenant_id, data_type) do update set keep_days = excluded.keep_days, updated_at = now()`, [x.p.tenantId, b.dataType, days]);
    await x.audit('retention.set', 'retention_rule', undefined, { dataType: b.dataType, keepDays: days });
    return { dataType: b.dataType, keepDays: days };
  });
  // Each kind of data: the table, its age column, and the extra condition that makes a row safe to erase.
  const KINDS = {
    notifications: { table: 'notifications', at: 'created_at', also: `status in ('sent','dead','skipped')` },
    visitors: { table: 'visitors', at: 'in_at', also: 'out_at is not null' },
  } as const;
  const due = (t: keyof typeof KINDS) => `from ${KINDS[t].table} where tenant_id = $1 and ${KINDS[t].also} and ${KINDS[t].at} < now() - make_interval(days => (select keep_days from retention_rules where tenant_id = $1 and data_type = '${t}'))`;
  k.secure('post', '/data-rights/erase', ['owner'], 'Run the erase job; dryRun (default true) only counts what would go', async (x) => {
    const b = await x.body(), dry = b.dryRun !== false;
    const counts: Record<string, number> = {};
    for (const t of ['notifications', 'visitors'] as const) {
      counts[t] = dry
        ? (await x.q.query(`select count(*)::int as n ${due(t)}`, [x.p.tenantId])).rows[0].n
        : (await x.q.query(`delete ${due(t)}`, [x.p.tenantId])).rowCount ?? 0;
    }
    const r = await x.q.query('insert into erase_runs (tenant_id, dry_run, counts, actor_id) values ($1,$2,$3,$4) returning id', [x.p.tenantId, dry, JSON.stringify(counts), x.p.userId]);
    await x.audit(dry ? 'erase.dry_run' : 'erase.run', 'erase_run', r.rows[0].id, counts);
    return { id: r.rows[0].id, dryRun: dry, counts };
  });

  // ---------- subject access export ----------
  k.secure('get', '/data-rights/learners/:id/export', [...ADMIN], 'Everything held about one learner and their guardians, as JSON', async (x) => {
    const l = await learnerOf(x, x.param('id'));
    const rows = async (sql: string) => (await x.q.query(sql, [l.id, x.p.tenantId])).rows;
    const data = {
      learner: l,
      profile: await rows('select dob, gender, address, previous_school as "previousSchool", medical_alert as "medicalAlert" from learner_profiles where learner_id = $1 and tenant_id = $2'),
      guardians: await rows('select u.name, u.email from guardianships g join users u on u.id = g.user_id where g.learner_id = $1 and g.tenant_id = $2'),
      emergencyContacts: await rows('select name, relationship, phone from emergency_contacts where learner_id = $1 and tenant_id = $2 and removed_at is null'),
      enrollments: await rows('select c.name as class from enrollments e join classes c on c.id = e.class_id where e.learner_id = $1 and e.tenant_id = $2'),
      attendance: await rows('select * from attendance_events where learner_id = $1 and tenant_id = $2 order by 1'),
      notes: await rows('select category, body, created_at as "createdAt" from learner_notes where learner_id = $1 and tenant_id = $2 order by id'),
      invoices: await rows('select number, kind, description, currency, amount_minor as "amountMinor", due_date as "dueDate" from invoices where learner_id = $1 and tenant_id = $2 order by created_at'),
      payments: await rows('select p.* from payments p join invoices i on i.id = p.invoice_id where i.learner_id = $1 and i.tenant_id = $2'),
      consents: await rows('select purpose, granted, given_by as "givenBy", note, created_at as "createdAt" from consents where learner_id = $1 and tenant_id = $2 order by id'),
    };
    await x.audit('subject_access.export', 'learner', l.id);
    x.c.header('Content-Disposition', `attachment; filename="learner-${l.id}.json"`);
    return x.c.json({ exportedAt: new Date().toISOString(), data });
  });

  // ---------- consent register ----------
  k.secure('post', '/data-rights/consents', [...ADMIN], 'Record that consent was given or withdrawn (never edited later)', async (x) => {
    const b = await x.body(), l = await learnerOf(x, uuid(b.learnerId, 'learnerId'));
    if (typeof b.granted !== 'boolean') throw bad('granted must be true or false');
    const r = await x.q.query('insert into consents (tenant_id, learner_id, purpose, granted, given_by, note, recorded_by) values ($1,$2,$3,$4,$5,$6,$7) returning id',
      [x.p.tenantId, l.id, str(b.purpose, 'purpose', 2, 100), b.granted, str(b.givenBy, 'givenBy', 2, 120), b.note ? str(b.note, 'note', 1, 500) : null, x.p.userId]);
    await x.audit('consent.record', 'learner', l.id, { purpose: b.purpose, granted: b.granted });
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/data-rights/consents', [...ADMIN], 'Current consent per learner and purpose, newest answer wins', async ({ q, p }) => ({
    consents: (await q.query(
      `select distinct on (c.learner_id, c.purpose) c.learner_id as "learnerId", l.name as learner, c.purpose, c.granted, c.given_by as "givenBy", c.created_at as "recordedAt"
         from consents c join learners l on l.id = c.learner_id where c.tenant_id = $1 order by c.learner_id, c.purpose, c.id desc limit 1000`, [p.tenantId])).rows,
  }));

  // ---------- deletion requests ----------
  k.secure('post', '/data-rights/deletion-requests', [...ADMIN], 'Log a request to delete a learner’s personal data', async (x) => {
    const b = await x.body(), l = await learnerOf(x, uuid(b.learnerId, 'learnerId'));
    const r = await x.q.query('insert into deletion_requests (tenant_id, learner_id, requested_by, reason, created_by) values ($1,$2,$3,$4,$5) returning id',
      [x.p.tenantId, l.id, str(b.requestedBy, 'requestedBy', 2, 120), b.reason ? str(b.reason, 'reason', 1, 500) : null, x.p.userId]);
    await x.audit('deletion.request', 'learner', l.id);
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/data-rights/deletion-requests', [...ADMIN], 'Deletion requests, newest first', async ({ q, p }) => ({
    requests: (await q.query(`select d.id, d.learner_id as "learnerId", l.name as learner, d.requested_by as "requestedBy", d.reason, d.status, d.decision_note as "decisionNote", d.created_at as "createdAt", d.decided_at as "decidedAt"
      from deletion_requests d join learners l on l.id = d.learner_id where d.tenant_id = $1 order by d.created_at desc limit 200`, [p.tenantId])).rows,
  }));
  k.secure('post', '/data-rights/deletion-requests/:id/decide', ['owner'], 'Approve (erases personal details, keeps financial records) or reject', async (x) => {
    const b = await x.body();
    if (!['approve', 'reject'].includes(String(b.decision))) throw bad('decision must be approve or reject');
    const note = str(b.note, 'note', 3, 500);
    const d = (await x.q.query(`update deletion_requests set status = $3, decided_by = $4, decided_at = now(), decision_note = $5
                                where id::text = $1 and tenant_id = $2 and status = 'pending' returning learner_id`,
      [x.param('id'), x.p.tenantId, b.decision === 'approve' ? 'approved' : 'rejected', x.p.userId, note])).rows[0];
    if (!d) throw new ApiError(404, 'not_found', 'No pending request with that id');
    if (b.decision === 'approve') {
      const t = x.p.tenantId, id = d.learner_id;
      await x.q.query(`update learners set name = 'Erased learner', external_id = null, archived = true where id = $1 and tenant_id = $2`, [id, t]);
      await x.q.query('update learner_profiles set dob = null, gender = null, address = null, previous_school = null, medical_alert = null where learner_id = $1 and tenant_id = $2', [id, t]);
      await x.q.query(`update emergency_contacts set name = 'Erased', phone = null, removed_at = coalesce(removed_at, now()), removal_reason = coalesce(removal_reason, 'Deletion request') where learner_id = $1 and tenant_id = $2`, [id, t]);
      await x.q.query('delete from guardianships where learner_id = $1 and tenant_id = $2', [id, t]);
    }
    await x.audit('deletion.decide', 'learner', d.learner_id, { decision: b.decision });
    return { status: b.decision === 'approve' ? 'approved' : 'rejected' };
  });
}
