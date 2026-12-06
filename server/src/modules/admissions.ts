import { emitEvent } from './integrations.ts';
import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, email, isoDay, str, todayIn, uuid } from '../validate.ts';

const staff = ['owner', 'registrar'] as const;
const NEXT: Record<string, string[]> = {
  enquiry: ['applied', 'withdrawn'], applied: ['review', 'withdrawn'], review: ['offered', 'waitlisted', 'declined', 'withdrawn'],
  waitlisted: ['offered', 'withdrawn'], offered: ['accepted', 'declined', 'withdrawn'], accepted: ['enrolled', 'withdrawn'], enrolled: [], declined: [], withdrawn: [],
};
const CLOSED = ['declined', 'withdrawn'];
const HOLDING = ['offered', 'accepted', 'enrolled'];       // these hold a seat
const dedupe = (child: string, mail: string) => `${child.trim().toLowerCase().replace(/\s+/g, ' ')}|${mail.trim().toLowerCase()}`;

export function admissionsModule(k: Kernel) {
  const programOf = async (x: Ctx, id: string) => {
    const p = (await x.q.query(`select p.*, (select count(*)::int from applications a where a.program_id = p.id and a.state = any($3)) as held from admission_programs p where p.id::text = $1 and p.tenant_id = $2`, [id, x.p.tenantId, HOLDING])).rows[0];
    if (!p) throw new ApiError(404, 'not_found', 'Programme not found');
    return p as { id: string; name: string; capacity: number; held: number; retention_days: number };
  };
  const appOf = async (x: Ctx, id: string) => {
    const a = (await x.q.query('select * from applications where id::text = $1 and tenant_id = $2', [id, x.p.tenantId])).rows[0];
    if (!a) throw new ApiError(404, 'not_found', 'Application not found');
    return a;
  };
  const event = (x: Ctx, appId: string, kind: string, o: { from?: string; to?: string; note?: string } = {}) =>
    x.q.query('insert into application_events (tenant_id, application_id, kind, from_state, to_state, note, actor_id) values ($1,$2,$3,$4,$5,$6,$7)', [x.p.tenantId, appId, kind, o.from ?? null, o.to ?? null, o.note ?? null, x.p.userId]);

  k.secure('post', '/admissions/programs', [...staff], 'Create an admissions programme with a seat capacity', async (x) => {
    const b = await x.body(), cap = Number(b.capacity);
    if (!Number.isInteger(cap) || cap < 0 || cap > 100000) throw bad('capacity must be a whole number of seats');
    const r = await x.q.query('insert into admission_programs (tenant_id, name, year_id, capacity, retention_days) values ($1,$2,$3,$4,$5) on conflict do nothing returning id', [x.p.tenantId, str(b.name, 'name', 1, 80), b.yearId ? uuid(b.yearId, 'yearId') : null, cap, b.retentionDays ? Number(b.retentionDays) : 180]);
    if (!r.rowCount) throw new ApiError(409, 'duplicate', 'A programme with that name already exists');
    await x.audit('admissions.program', 'program', r.rows[0].id);
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/admissions/programs', [...staff], 'Programmes with seat counts and pipeline totals', async (x) => ({
    programs: (await x.q.query(
      `select p.id, p.name, p.capacity, (select count(*)::int from applications a where a.program_id = p.id and a.state = any($2)) as held,
              (select coalesce(jsonb_object_agg(s, n), '{}') from (select state as s, count(*)::int as n from applications a where a.program_id = p.id group by state) z) as pipeline,
              (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'required', r.required) order by r.name), '[]') from admission_requirements r where r.program_id = p.id) as requirements
         from admission_programs p where p.tenant_id = $1 order by p.name`, [x.p.tenantId, HOLDING])).rows,
  }));
  k.secure('post', '/admissions/programs/:id/requirements', [...staff], 'Add a document to the checklist (tracked only, never uploaded)', async (x) => {
    const p = await programOf(x, x.param('id')), b = await x.body();
    const r = await x.q.query('insert into admission_requirements (tenant_id, program_id, name, required) values ($1,$2,$3,$4) on conflict do nothing returning id', [x.p.tenantId, p.id, str(b.name, 'name', 1, 80), b.required !== false]);
    if (!r.rowCount) throw new ApiError(409, 'duplicate', 'That document is already on the checklist');
    return x.c.json({ id: r.rows[0].id }, 201);
  });

  k.secure('post', '/admissions/applications', [...staff], 'Record an enquiry or application (repeat submissions are refused)', async (x) => {
    const b = await x.body(), p = await programOf(x, String(b.programId)), child = str(b.childName, 'childName', 2, 120), gmail = email(b.guardianEmail);
    try {
      const r = await x.q.query(
        `insert into applications (tenant_id, program_id, child_name, child_dob, guardian_name, guardian_email, guardian_phone, dedupe_key, state, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
        [x.p.tenantId, p.id, child, b.childDob ? isoDay(b.childDob, 'childDob') : null, str(b.guardianName, 'guardianName', 2, 120), gmail, b.guardianPhone ? str(b.guardianPhone, 'guardianPhone', 5, 30) : null, dedupe(child, gmail), b.state === 'applied' ? 'applied' : 'enquiry', x.p.userId]);
      await event(x, r.rows[0].id, 'state', { to: b.state === 'applied' ? 'applied' : 'enquiry' });
      await x.audit('admissions.create', 'application', r.rows[0].id);
      return x.c.json({ id: r.rows[0].id }, 201);
    } catch (e: any) { if (e.code === '23505') throw new ApiError(409, 'duplicate', 'This child already has a live application with that guardian in this programme.'); throw e; }
  });
  k.secure('get', '/admissions/applications', [...staff], 'Applications, filtered by programme and state', async (x) => ({
    applications: (await x.q.query(
      `select a.id, a.program_id as "programId", a.child_name as child, a.guardian_name as guardian, a.guardian_email as "guardianEmail", a.state, a.created_at as "createdAt", a.erased_at is not null as erased,
              (select count(*)::int from admission_requirements r where r.program_id = a.program_id and r.required and not exists (select 1 from application_documents d where d.application_id = a.id and d.requirement_id = r.id and d.status = 'verified')) as "documentsOutstanding"
         from applications a where a.tenant_id = $1 and ($2::text is null or a.program_id::text = $2) and ($3::text is null or a.state = $3) order by a.created_at desc limit 500`, [x.p.tenantId, x.qs('programId') ?? null, x.qs('state') ?? null])).rows,
  }));
  k.secure('get', '/admissions/applications/:id', [...staff], 'One application with its history and checklist', async (x) => {
    const a = await appOf(x, x.param('id'));
    const events = (await x.q.query(`select e.kind, e.from_state as "from", e.to_state as "to", e.note, e.created_at as "at", u.name as actor from application_events e join users u on u.id = e.actor_id where e.application_id = $1 order by e.id`, [a.id])).rows;
    const checklist = (await x.q.query(`select r.id, r.name, r.required, d.status, d.note from admission_requirements r left join application_documents d on d.requirement_id = r.id and d.application_id = $1 where r.program_id = $2 order by r.name`, [a.id, a.program_id])).rows;
    const dup = a.learner_id ? [] : (await x.q.query(`select l.id, l.name from learners l where l.tenant_id = $1 and lower(l.name) = lower($2) and not l.archived`, [x.p.tenantId, a.child_name ?? ''])).rows;
    await x.audit('admissions.view', 'application', a.id);
    return { application: { id: a.id, state: a.state, child: a.child_name, childDob: a.child_dob, guardian: a.guardian_name, guardianEmail: a.guardian_email, guardianPhone: a.guardian_phone, learnerId: a.learner_id, erased: !!a.erased_at, retainUntil: a.retain_until }, events, checklist, possibleDuplicates: dup };
  });

  k.secure('post', '/admissions/applications/:id/transition', [...staff], 'Move an application along the pipeline (offers respect seat capacity)', async (x) => {
    const a = await appOf(x, x.param('id')), b = await x.body(), to = String(b.to);
    if (!NEXT[a.state]?.includes(to)) throw new ApiError(409, 'bad_state', `An application that is ${a.state} cannot become ${to}`);
    const prog = await programOf(x, a.program_id);
    if (to === 'review') {
      const missing = (await x.q.query(`select r.name from admission_requirements r where r.program_id = $1 and r.required and not exists (select 1 from application_documents d where d.application_id = $2 and d.requirement_id = r.id and d.status in ('received','verified'))`, [prog.id, a.id])).rows;
      if (missing.length) throw new ApiError(409, 'documents_missing', `Still needed before review: ${missing.map((m) => m.name).join(', ')}`);
    }
    if (to === 'offered' && prog.held >= prog.capacity) throw new ApiError(409, 'no_seat', `${prog.name} is full (${prog.capacity} seats). Waitlist this application instead.`);
    const note = b.note ? str(b.note, 'note', 1, 300) : null;
    await x.q.query(`update applications set state = $2, updated_at = now(), waitlisted_at = case when $2 = 'waitlisted' then now() else waitlisted_at end,
                       retain_until = case when $2 in ('declined','withdrawn') then ($3::date + $4::int) else retain_until end where id = $1`, [a.id, to, todayIn(x.p.timezone), prog.retention_days]);
    await event(x, a.id, 'state', { from: a.state, to, note: note ?? undefined });
    await x.audit('admissions.transition', 'application', a.id, { from: a.state, to });
    await emitEvent(x.q, x.p.tenantId, 'admission.updated', { applicationId: a.id, state: to });
    return { state: to };
  });
  // When a seat frees up, offer it to the longest-waiting application.
  k.secure('post', '/admissions/programs/:id/promote', [...staff], 'Offer a free seat to the longest-waiting application', async (x) => {
    const prog = await programOf(x, x.param('id'));
    if (prog.held >= prog.capacity) throw new ApiError(409, 'no_seat', 'No free seat');
    const next = (await x.q.query(`select id from applications where program_id = $1 and state = 'waitlisted' order by waitlisted_at limit 1 for update`, [prog.id])).rows[0];
    if (!next) throw new ApiError(404, 'not_found', 'Nobody is waitlisted');
    await x.q.query(`update applications set state = 'offered', updated_at = now() where id = $1`, [next.id]);
    await event(x, next.id, 'state', { from: 'waitlisted', to: 'offered', note: 'Seat released from waitlist' });
    await x.audit('admissions.promote', 'application', next.id);
    return { id: next.id };
  });
  k.secure('put', '/admissions/applications/:id/documents', [...staff], 'Record that a required document was received, verified or rejected', async (x) => {
    const a = await appOf(x, x.param('id')), b = await x.body(), status = String(b.status);
    if (!['received', 'verified', 'rejected'].includes(status)) throw bad('status must be received, verified or rejected');
    const ok = await x.q.query('select 1 from admission_requirements where id = $1 and program_id = $2', [uuid(b.requirementId, 'requirementId'), a.program_id]);
    if (!ok.rowCount) throw new ApiError(404, 'not_found', 'That document is not on this programme’s checklist');
    await x.q.query(`insert into application_documents (application_id, requirement_id, tenant_id, status, note, updated_by) values ($1,$2,$3,$4,$5,$6)
                     on conflict (application_id, requirement_id) do update set status = $4, note = $5, updated_by = $6, updated_at = now()`, [a.id, b.requirementId, x.p.tenantId, status, b.note ? str(b.note, 'note', 1, 200) : null, x.p.userId]);
    await event(x, a.id, 'document', { note: `${status}: ${b.requirementId}` });
    return { ok: true };
  });
  k.secure('post', '/admissions/applications/:id/contact', [...staff], 'Log that the family was contacted (channel and outcome)', async (x) => {
    const a = await appOf(x, x.param('id'));
    await event(x, a.id, 'contact', { note: str((await x.body()).note, 'note', 3, 300) });
    return { ok: true };
  });

  // Conversion: learner + guardian link + enrolment, once. Repeating returns the same learner; any failure rolls everything back.
  k.secure('post', '/admissions/applications/:id/enrol', [...staff], 'Convert an accepted application into a learner, guardian link and class enrolment', async (x) => {
    const a = await appOf(x, x.param('id')), b = await x.body();
    if (a.learner_id) return { learnerId: a.learner_id, repeated: true };
    if (a.erased_at) throw new ApiError(409, 'erased', 'This application’s personal details were erased');
    if (a.state !== 'accepted') throw new ApiError(409, 'bad_state', 'Only an accepted application can be enrolled');
    const cls = (await x.q.query('select id from classes where id::text = $1 and tenant_id = $2', [String(b.classId), x.p.tenantId])).rows[0];
    if (!cls) throw new ApiError(404, 'not_found', 'Class not found');
    const dup = (await x.q.query(`select l.id from learners l where l.tenant_id = $1 and lower(l.name) = lower($2) and not l.archived limit 1`, [x.p.tenantId, a.child_name])).rows[0];
    if (dup && b.confirmNotDuplicate !== true) throw new ApiError(409, 'possible_duplicate', 'A learner with this name already exists. If this is a different child, repeat with confirmNotDuplicate: true.');
    const learner = (await x.q.query('insert into learners (tenant_id, name) values ($1,$2) returning id', [x.p.tenantId, a.child_name])).rows[0];
    await x.q.query('insert into enrollments (tenant_id, class_id, learner_id) values ($1,$2,$3)', [x.p.tenantId, cls.id, learner.id]);
    const g = await x.q.query(`insert into guardianships (tenant_id, user_id, learner_id) select $1, u.id, $3 from users u where u.tenant_id = $1 and u.email = $2 and 'guardian' = any(u.roles) and u.active on conflict do nothing`, [x.p.tenantId, a.guardian_email, learner.id]);
    await x.q.query(`update applications set learner_id = $2, state = 'enrolled', updated_at = now() where id = $1 and learner_id is null`, [a.id, learner.id]);
    await event(x, a.id, 'convert', { from: 'accepted', to: 'enrolled', note: g.rowCount ? 'Guardian account linked' : 'No guardian account with that email yet: link one from the learner page' });
    await x.audit('admissions.enrol', 'application', a.id, { learnerId: learner.id });
    return x.c.json({ learnerId: learner.id, guardianLinked: !!g.rowCount }, 201);
  });

  // Retention: personal details of closed applications are erased once their retention date passes. The pipeline history stays.
  k.secure('post', '/admissions/purge', ['owner'], 'Erase personal details of closed applications past their retention date', async (x) => {
    const r = await x.q.query(`update applications set child_name = null, child_dob = null, guardian_name = null, guardian_email = null, guardian_phone = null, dedupe_key = id::text, erased_at = now()
                               where tenant_id = $1 and state in ('declined','withdrawn') and retain_until < $2 and erased_at is null`, [x.p.tenantId, todayIn(x.p.timezone)]);
    await x.audit('admissions.purge', 'tenant', x.p.tenantId, { erased: r.rowCount });
    return { erased: r.rowCount };
  });
}
