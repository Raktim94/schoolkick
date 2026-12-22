import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, str, uuid } from '../validate.ts';

const ADMIN = ['owner', 'registrar'] as const;
const TYPES = ['notifications', 'visitors', 'financial', 'clinic_visits', 'incidents'] as const;

// Each kind of data: the table, its age column, and the extra condition that makes a row safe to erase.
const KINDS = {
  notifications: { table: 'notifications', at: 'created_at', also: `status in ('sent','dead','skipped')` },
  visitors: { table: 'visitors', at: 'in_at', also: 'out_at is not null' },
  clinic_visits: { table: 'clinic_visits', at: 'visited_at', also: 'true' },
  incidents: { table: 'incidents', at: 'created_at', also: `status = 'closed'` },
} as const;
const due = (t: keyof typeof KINDS, autoOnly: boolean) => `from ${KINDS[t].table} where tenant_id = $1 and ${KINDS[t].also} and ${KINDS[t].at} < now() - make_interval(days => (select keep_days from retention_rules where tenant_id = $1 and data_type = '${t}'${autoOnly ? ' and auto_erase' : ''}))`;
type Q = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> };
/** Count (dry) or delete rows past their retention period. autoOnly = only kinds the owner switched to scheduled erase. */
export async function eraseExpired(q: Q, tenantId: string, dry: boolean, autoOnly: boolean): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const t of Object.keys(KINDS) as (keyof typeof KINDS)[]) {
    counts[t] = dry
      ? (await q.query(`select count(*)::int as n ${due(t, autoOnly)}`, [tenantId])).rows[0].n
      : (await q.query(`delete ${due(t, autoOnly)}`, [tenantId])).rowCount ?? 0;
  }
  return counts;
}
/** Scheduled erase: once a day per school that turned it on. Safe if two processes run (advisory lock + 20h gap check). */
export async function runScheduledErase(db: import('../db.ts').Db): Promise<number> {
  const c = await db.connect();
  let done = 0;
  try {
    const { rows } = await c.query(`select distinct tenant_id from retention_rules where auto_erase`);
    for (const { tenant_id } of rows) {
      await c.query('begin');
      try {
        const lock = (await c.query(`select pg_try_advisory_xact_lock(hashtext('erase:' || $1)) as ok`, [tenant_id])).rows[0].ok;
        const recent = (await c.query(`select 1 from erase_runs where tenant_id = $1 and actor_id is null and created_at > now() - interval '20 hours'`, [tenant_id])).rows.length;
        if (lock && !recent) {
          await c.query(`set local role campusos_app; select set_config('app.tenant_id', '${tenant_id}', true)`);
          const counts = await eraseExpired(c, tenant_id, false, true);
          const r = await c.query('insert into erase_runs (tenant_id, dry_run, counts, actor_id) values ($1,false,$2,null) returning id', [tenant_id, JSON.stringify(counts)]);
          await c.query(`insert into audit_events (tenant_id, actor_id, action, entity, entity_id, meta) values ($1,null,'erase.scheduled','erase_run',$2,$3)`, [tenant_id, String(r.rows[0].id), JSON.stringify(counts)]);
          done++;
        }
        await c.query('commit');
      } catch (e) { await c.query('rollback').catch(() => {}); throw e; }
    }
  } finally { c.release(); }
  return done;
}

export function dataRightsModule(k: Kernel) {
  const learnerOf = async (x: Ctx, id: string) => {
    const l = (await x.q.query('select id, name, external_id as "externalId", archived, created_at as "createdAt" from learners where id::text = $1 and tenant_id = $2', [id, x.p.tenantId])).rows[0];
    if (!l) throw new ApiError(404, 'not_found', 'Learner not found');
    return l;
  };

  // ---------- retention rules and erase runs ----------
  k.secure('get', '/data-rights/retention', [...ADMIN], 'Retention rules and recent erase runs', async ({ q, p }) => ({
    rules: (await q.query('select data_type as "dataType", keep_days as "keepDays", auto_erase as "autoErase", updated_at as "updatedAt" from retention_rules where tenant_id = $1 order by data_type', [p.tenantId])).rows,
    runs: (await q.query('select id, dry_run as "dryRun", counts, created_at as "createdAt" from erase_runs where tenant_id = $1 order by created_at desc limit 20', [p.tenantId])).rows,
    note: 'Financial records are never erased by a job; their period is the legal minimum you must keep them for.',
  }));
  k.secure('put', '/data-rights/retention', ['owner'], 'Set how long a kind of data is kept (30 days to 100 years)', async (x) => {
    const b = await x.body();
    if (!TYPES.includes(b.dataType as never)) throw bad(`dataType must be one of ${TYPES.join(', ')}`);
    const days = Number(b.keepDays);
    if (!Number.isInteger(days) || days < 30 || days > 36500) throw bad('keepDays must be a whole number from 30 to 36500');
    const auto = b.autoErase === true;
    if (auto && b.dataType === 'financial') throw bad('Financial records are never erased by a job');
    await x.q.query(`insert into retention_rules (tenant_id, data_type, keep_days, auto_erase) values ($1,$2,$3,$4)
                     on conflict (tenant_id, data_type) do update set keep_days = excluded.keep_days, auto_erase = excluded.auto_erase, updated_at = now()`, [x.p.tenantId, b.dataType, days, auto]);
    await x.audit('retention.set', 'retention_rule', undefined, { dataType: b.dataType, keepDays: days, autoErase: auto });
    return { dataType: b.dataType, keepDays: days, autoErase: auto };
  });
  k.secure('post', '/data-rights/erase', ['owner'], 'Run the erase job; dryRun (default true) only counts what would go', async (x) => {
    const b = await x.body(), dry = b.dryRun !== false;
    const counts = await eraseExpired(x.q, x.p.tenantId, dry, false);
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
      profile: await rows('select dob, gender, address, previous_school as "previousSchool", medical_alert as "medicalAlert", pen, apaar_id as "apaarId" from learner_profiles where learner_id = $1 and tenant_id = $2'),
      profileHistory: await rows(`select previous, changed_at as "changedAt" from profile_history where subject_kind = 'learner' and subject_id = $1 and tenant_id = $2 order by id`),
      progressCards: await rows('select period, stage, content, published_at as "publishedAt" from progress_cards where learner_id = $1 and tenant_id = $2 order by period'),
      guardians: await rows('select u.name, u.email from guardianships g join users u on u.id = g.user_id where g.learner_id = $1 and g.tenant_id = $2'),
      emergencyContacts: await rows('select name, relationship, phone from emergency_contacts where learner_id = $1 and tenant_id = $2 and removed_at is null'),
      enrollments: await rows('select c.name as class from enrollments e join classes c on c.id = e.class_id where e.learner_id = $1 and e.tenant_id = $2'),
      attendance: await rows('select * from attendance_events where learner_id = $1 and tenant_id = $2 order by 1'),
      notes: await rows('select category, body, created_at as "createdAt" from learner_notes where learner_id = $1 and tenant_id = $2 order by id'),
      invoices: await rows('select number, kind, description, currency, amount_minor as "amountMinor", due_date as "dueDate" from invoices where learner_id = $1 and tenant_id = $2 order by created_at'),
      payments: await rows('select p.* from payments p join invoices i on i.id = p.invoice_id where i.learner_id = $1 and i.tenant_id = $2'),
      marks: await rows('select a.name as assessment, m.status, m.score, m.reason, m.created_at as "at" from mark_entries m join assessments a on a.id = m.assessment_id where m.learner_id = $1 and m.tenant_id = $2 order by m.id'),
      reportCards: await rows('select version, data, created_at as "issuedAt" from report_cards where learner_id = $1 and tenant_id = $2 order by created_at'),
      certificates: await rows('select number, kind, body, issued_at as "issuedAt" from certificates where learner_id = $1 and tenant_id = $2 order by issued_at'),
      homework: await rows('select h.title, s.status, s.created_at as "at" from homework_status s join homework h on h.id = s.homework_id where s.learner_id = $1 and s.tenant_id = $2 order by s.id'),
      messages: await rows('select t.subject, m.body, m.created_at as "at" from parent_messages m join parent_threads t on t.id = m.thread_id where t.learner_id = $1 and t.tenant_id = $2 order by m.id'),
      earlyLeave: await rows('select reason, leave_on as "leaveOn", state from early_leave_requests where learner_id = $1 and tenant_id = $2 order by created_at'),
      pickup: await rows('select person_name as name, relationship, phone, valid_from as "validFrom", valid_to as "validTo" from pickup_authorisations where learner_id = $1 and tenant_id = $2 order by created_at'),
      healthNotes: await rows('select kind, body, created_at as "createdAt" from health_notes where learner_id = $1 and tenant_id = $2 and removed_at is null order by created_at'),
      clinicVisits: await rows('select complaint, action, visited_at as "visitedAt" from clinic_visits where learner_id = $1 and tenant_id = $2 order by visited_at'),
      incidents: await rows('select kind, description, action_taken as "actionTaken", created_at as "createdAt" from incidents where learner_id = $1 and tenant_id = $2 order by created_at'),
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
      await x.q.query(`update learners set name = 'Erased learner', external_id = null, archived = true, left_on = null, left_reason = null where id = $1 and tenant_id = $2`, [id, t]);
      await x.q.query('update learner_profiles set dob = null, gender = null, address = null, previous_school = null, medical_alert = null, pen = null, apaar_id = null where learner_id = $1 and tenant_id = $2', [id, t]);
      await x.q.query(`delete from profile_history where subject_kind = 'learner' and subject_id = $1 and tenant_id = $2`, [id, t]);
      await x.q.query('delete from progress_cards where learner_id = $1 and tenant_id = $2', [id, t]);
      await x.q.query(`update emergency_contacts set name = 'Erased', phone = null, removed_at = coalesce(removed_at, now()), removal_reason = coalesce(removal_reason, 'Deletion request') where learner_id = $1 and tenant_id = $2`, [id, t]);
      await x.q.query(`update learner_notes set body = '[Erased on request]' where learner_id = $1 and tenant_id = $2 and body <> '[Erased on request]'`, [id, t]);
      // A guardian account that belongs to no other learner is personal data of its own: anonymise, lock and sign out.
      const gone = (await x.q.query(`update users u set name = 'Erased guardian', email = 'erased-' || u.id || '@erased.invalid', pw_hash = '!', active = false
        where u.tenant_id = $2 and u.roles = array['guardian']::text[]
          and exists (select 1 from guardianships g where g.user_id = u.id and g.learner_id = $1)
          and not exists (select 1 from guardianships g where g.user_id = u.id and g.learner_id <> $1)
        returning u.id`, [id, t])).rows.map((r: any) => r.id);
      if (gone.length) await x.q.query('delete from contact_channels where user_id = any($1::uuid[])', [gone]);
      if (gone.length) await x.q.query('delete from sessions where user_id = any($1::uuid[])', [gone]);
      await x.q.query('delete from health_notes where learner_id = $1 and tenant_id = $2', [id, t]);
      await x.q.query('delete from clinic_visits where learner_id = $1 and tenant_id = $2', [id, t]);
      await x.q.query(`update incidents set description = '[Erased on request]', action_taken = null where learner_id = $1 and tenant_id = $2`, [id, t]);
      await x.q.query(`update hostel_visitors set visitor_name = 'Erased', relation = null where learner_id = $1 and tenant_id = $2`, [id, t]);
      // The learner's own sign-in is their personal data too.
      const own = (await x.q.query(`update users u set name = 'Erased learner', email = 'erased-' || u.id || '@erased.invalid', pw_hash = '!', active = false
        from learner_accounts a where a.user_id = u.id and a.learner_id = $1 and u.tenant_id = $2 returning u.id`, [id, t])).rows.map((r: any) => r.id);
      if (own.length) {
        await x.q.query('delete from sessions where user_id = any($1::uuid[])', [own]);
        await x.q.query('delete from contact_channels where user_id = any($1::uuid[])', [own]);
        await x.q.query('update learner_accounts set revoked_at = coalesce(revoked_at, now()) where learner_id = $1 and tenant_id = $2', [id, t]);
      }
      // Copies of the name and other details held elsewhere.
      for (const sql of [
        `update learner_account_requests set email = 'erased-' || id || '@erased.invalid', notify_error = null where learner_id = $1 and tenant_id = $2`,
        `update applications set child_name = null, child_dob = null, guardian_name = null, guardian_email = null, guardian_phone = null, dedupe_key = id::text, erased_at = coalesce(erased_at, now()) where learner_id = $1 and tenant_id = $2`,
        `update report_cards set data = jsonb_set(data, '{learner}', jsonb_build_object('id', learner_id, 'name', 'Erased learner', 'studentId', null)) where learner_id = $1 and tenant_id = $2`,
        `update certificates set body = '[Erased on request]', detail = null where learner_id = $1 and tenant_id = $2`,
        `update pickup_authorisations set person_name = 'Erased', phone = null, revoked_at = coalesce(revoked_at, now()), revoked_reason = coalesce(revoked_reason, 'Deletion request') where learner_id = $1 and tenant_id = $2`,
        `update early_leave_requests set reason = '[Erased on request]' where learner_id = $1 and tenant_id = $2`,
        `update parent_messages set body = '[Erased on request]' where tenant_id = $2 and thread_id in (select id from parent_threads where learner_id = $1)`,
        `update parent_threads set subject = '[Erased on request]' where learner_id = $1 and tenant_id = $2`,
        `update hostel_complaints set body = '[Erased on request]', resolution = null where learner_id = $1 and tenant_id = $2`,
        `update alumni set employer = null, role_title = null, show_in_directory = false where learner_id = $1 and tenant_id = $2`,
        // accommodations can describe a disability, so it goes even though the registration itself is kept.
        `update exam_registrations set accommodations = null, override_reason = case when override_reason is null then null else '[Erased on request]' end where learner_id = $1 and tenant_id = $2`,
        `update hostel_outpasses set reason = '[Erased on request]' where learner_id = $1 and tenant_id = $2`,
        `update achievements set title = '[Erased on request]' where learner_id = $1 and tenant_id = $2`,
        // The recycle bin holds whole rows that could otherwise be put back.
        `delete from recycle_items where tenant_id = $2 and position($1::text in payload::text) > 0`,
      ]) await x.q.query(sql, [id, t]);
      await x.q.query('delete from guardianships where learner_id = $1 and tenant_id = $2', [id, t]);
    }
    await x.audit('deletion.decide', 'learner', d.learner_id, { decision: b.decision });
    return { status: b.decision === 'approve' ? 'approved' : 'rejected' };
  });
}
