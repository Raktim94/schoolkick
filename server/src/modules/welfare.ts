import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, str, uuid } from '../validate.ts';
import { enqueueForGuardians } from '../notify.ts';

const NAMED = ['owner', 'registrar'] as const;   // health details and incident records: these roles only, and every read is audited

export function welfareModule(k: Kernel) {
  const learner = async (x: Ctx, id: unknown) => {
    const l = (await x.q.query('select id from learners where id::text = $1 and tenant_id = $2', [uuid(id, 'learnerId'), x.p.tenantId])).rows[0];
    if (!l) throw new ApiError(404, 'not_found', 'Learner not found');
    return l.id as string;
  };
  // ---- health notes and allergy flags ----
  k.secure('post', '/welfare/health-notes', [...NAMED], 'Add a health note; an alert flag shows teachers a minimal warning', async (x) => {
    const b = await x.body();
    if (!['allergy', 'condition', 'note'].includes(String(b.kind))) throw bad('kind must be allergy, condition or note');
    const r = await x.q.query('insert into health_notes (tenant_id, learner_id, kind, body, alert, created_by) values ($1,$2,$3,$4,$5,$6) returning id', [x.p.tenantId, await learner(x, b.learnerId), b.kind, str(b.body, 'body', 1, 500), b.alert === true || b.kind === 'allergy', x.p.userId]);
    await x.audit('health.add', 'health_note', r.rows[0].id);
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/welfare/health-notes', [...NAMED], 'Health notes for one learner (this read is audited)', async (x) => {
    const lid = await learner(x, x.qs('learnerId'));
    await x.audit('health.read', 'learner', lid);
    return { notes: (await x.q.query(`select id, kind, body, alert, created_at as "createdAt" from health_notes where learner_id = $1 and tenant_id = $2 and removed_at is null order by created_at desc`, [lid, x.p.tenantId])).rows };
  });
  k.secure('post', '/welfare/health-notes/:id/remove', [...NAMED], 'Remove a health note', async (x) => {
    const r = await x.q.query('update health_notes set removed_at = now() where id::text = $1 and tenant_id = $2 and removed_at is null returning id', [x.param('id'), x.p.tenantId]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Note not found');
    await x.audit('health.remove', 'health_note', r.rows[0].id);
    return { ok: true };
  });
  // Teachers get the name and the kind of warning only: never the detail.
  k.secure('get', '/welfare/alerts', [...NAMED, 'teacher'], 'Learners with a health alert (names and kind only)', async ({ q, p }) => ({
    alerts: (await q.query(`select distinct l.id as "learnerId", l.name as learner, h.kind from health_notes h join learners l on l.id = h.learner_id where h.tenant_id = $1 and h.alert and h.removed_at is null and not l.archived order by l.name`, [p.tenantId])).rows }));

  // ---- clinic ----
  k.secure('post', '/welfare/clinic-visits', [...NAMED], 'Record a clinic visit', async (x) => {
    const b = await x.body();
    const r = await x.q.query('insert into clinic_visits (tenant_id, learner_id, complaint, action, created_by) values ($1,$2,$3,$4,$5) returning id', [x.p.tenantId, await learner(x, b.learnerId), str(b.complaint, 'complaint', 2, 300), b.action ? str(b.action, 'action', 2, 300) : null, x.p.userId]);
    await x.audit('clinic.add', 'clinic_visit', r.rows[0].id);
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/welfare/clinic-visits', [...NAMED], 'Clinic visits, newest first (this read is audited)', async (x) => {
    await x.audit('clinic.read', 'clinic_visit');
    return { visits: (await x.q.query(`select v.id, l.name as learner, v.visited_at as "visitedAt", v.complaint, v.action from clinic_visits v join learners l on l.id = v.learner_id where v.tenant_id = $1 order by v.visited_at desc limit 200`, [x.p.tenantId])).rows };
  });

  // ---- incidents and discipline ----
  k.secure('post', '/welfare/incidents', [...NAMED], 'Log an incident or discipline matter; choose whether the family is told', async (x) => {
    const b = await x.body();
    if (!['incident', 'discipline'].includes(String(b.kind)) || !['low', 'medium', 'high'].includes(String(b.severity))) throw bad('kind is incident or discipline; severity is low, medium or high');
    const lid = await learner(x, b.learnerId);
    const r = await x.q.query('insert into incidents (tenant_id, learner_id, kind, severity, description, notify_guardian, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [x.p.tenantId, lid, b.kind, b.severity, str(b.description, 'description', 3, 2000), b.notifyGuardian === true, x.p.userId]);
    if (b.notifyGuardian === true) await enqueueForGuardians(x.q, x.p.tenantId, lid, 'incident_notice', `incident:${r.rows[0].id}`);
    await x.audit('incident.add', 'incident', r.rows[0].id, { severity: b.severity });
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('post', '/welfare/incidents/:id/action', [...NAMED], 'Record the action taken and close the matter', async (x) => {
    const b = await x.body();
    const r = await x.q.query(`update incidents set action_taken = $3, status = 'closed' where id::text = $1 and tenant_id = $2 and status = 'open' returning id`, [x.param('id'), x.p.tenantId, str(b.actionTaken, 'actionTaken', 3, 1000)]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'No open incident with that id');
    await x.audit('incident.close', 'incident', r.rows[0].id);
    return { ok: true };
  });
  k.secure('get', '/welfare/incidents', [...NAMED], 'Incident log (this read is audited)', async (x) => {
    await x.audit('incident.read', 'incident');
    return { incidents: (await x.q.query(`select i.id, l.name as learner, i.kind, i.severity, i.description, i.action_taken as "actionTaken", i.status, i.notify_guardian as "notifyGuardian", i.created_at as "createdAt" from incidents i join learners l on l.id = i.learner_id where i.tenant_id = $1 order by i.created_at desc limit 200`, [x.p.tenantId])).rows };
  });
}
