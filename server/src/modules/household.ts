import { ApiError } from '../kernel.ts';
import type { Kernel } from '../kernel.ts';
import { bad, email, isoDay, str, todayIn, uuid } from '../validate.ts';

export function householdModule(k: Kernel) {
  const staff = ['owner', 'registrar'] as const;

  const learnerOk = async (x: { q: any; p: { tenantId: string } }, id: string) => {
    if (!(await x.q.query('select 1 from learners where id = $1 and tenant_id = $2', [id, x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'Learner not found');
  };

  k.secure('get', '/learners/:id/household', [...staff], 'Who may see this learner, with effective dates, history and emergency contacts', async (x) => {
    const id = uuid(x.param('id'), 'id'); await learnerOk(x, id);
    const today = todayIn(x.p.timezone);
    const grants = (await x.q.query(
      `select g.user_id as "userId", u.name, u.email, g.kind, g.can_pay as "canPay", g.starts_on::text as "startsOn", g.ends_on::text as "endsOn", g.purpose, g.authorized_by as "authorizedBy"
         from guardianship_grants g join users u on u.id = g.user_id where g.learner_id = $1 order by u.name`, [id])).rows
      .map((g) => ({ ...g, inForce: g.kind === 'guardian' && (!g.startsOn || g.startsOn <= today) && (!g.endsOn || g.endsOn >= today) }));
    const history = (await x.q.query(
      `select h.change, h.kind, h.can_pay as "canPay", h.starts_on::text as "startsOn", h.ends_on::text as "endsOn", h.purpose, h.authorized_by as "authorizedBy", h.note, h.created_at as "at", u.name as person, a.name as actor
         from guardianship_history h join users u on u.id = h.user_id join users a on a.id = h.actor_id where h.learner_id = $1 order by h.id desc limit 100`, [id])).rows;
    const contacts = (await x.q.query(
      `select id, name, relationship, phone, retain_until::text as "retainUntil" from emergency_contacts where learner_id = $1 and removed_at is null and retain_until >= $2 order by created_at`, [id, today])).rows;
    await x.audit('household.view', 'learner', id);   // contact details are sensitive: reads are recorded too
    return { grants, history, emergencyContacts: contacts };
  });

  k.secure('put', '/learners/:id/household/guardians', [...staff], 'Grant, change or restrict a guardian account (recorded with purpose, authoriser and dates)', async (x) => {
    const id = uuid(x.param('id'), 'id'), b = await x.body(); await learnerOk(x, id);
    const kind = b.kind === undefined ? 'guardian' : String(b.kind);
    if (!['guardian', 'restricted'].includes(kind)) throw bad('kind must be guardian or restricted');
    const startsOn = b.startsOn ? isoDay(b.startsOn, 'startsOn') : null, endsOn = b.endsOn ? isoDay(b.endsOn, 'endsOn') : null;
    if (startsOn && endsOn && endsOn < startsOn) throw bad('endsOn must not be before startsOn');
    const purpose = str(b.purpose, 'purpose', 3, 200), authorizedBy = str(b.authorizedBy, 'authorizedBy', 2, 200), canPay = kind === 'guardian' && b.canPay !== false;
    const u = (await x.q.query(`select id from users where tenant_id = $1 and email = $2 and 'guardian' = any(roles)`, [x.p.tenantId, email(b.email)])).rows[0];
    if (!u) throw new ApiError(404, 'not_found', 'No guardian account with that email');
    const had = (await x.q.query('select 1 from guardianship_grants where user_id = $1 and learner_id = $2', [u.id, id])).rowCount;
    await x.q.query(
      `insert into guardianship_grants (tenant_id, user_id, learner_id, can_pay, kind, starts_on, ends_on, purpose, authorized_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       on conflict (user_id, learner_id) do update set can_pay = $4, kind = $5, starts_on = $6, ends_on = $7, purpose = $8, authorized_by = $9, updated_at = now()`,
      [x.p.tenantId, u.id, id, canPay, kind, startsOn, endsOn, purpose, authorizedBy]);
    await x.q.query(`insert into guardianship_history (tenant_id, learner_id, user_id, change, kind, can_pay, starts_on, ends_on, purpose, authorized_by, note, actor_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [x.p.tenantId, id, u.id, kind === 'restricted' ? 'restrict' : had ? 'update' : 'grant', kind, canPay, startsOn, endsOn, purpose, authorizedBy, b.note ? str(b.note, 'note', 1, 300) : null, x.p.userId]);
    await x.audit('household.guardian', 'learner', id, { user: u.id, kind, canPay });
    return { ok: true };
  });

  k.secure('post', '/learners/:id/household/withdraw', [...staff], 'Withdraw a guardian’s access now (open sessions and queued messages stop at once)', async (x) => {
    const id = uuid(x.param('id'), 'id'), b = await x.body(), reason = str(b.reason, 'reason', 3, 300);
    const yesterday = new Date(Date.parse(todayIn(x.p.timezone) + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10);
    const r = await x.q.query('update guardianship_grants set ends_on = $3, updated_at = now() where learner_id = $1 and user_id = $2 returning kind, can_pay, starts_on::text as s, purpose, authorized_by', [id, uuid(b.userId, 'userId'), yesterday]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'That person is not linked to this learner');
    const g = r.rows[0];
    await x.q.query(`insert into guardianship_history (tenant_id, learner_id, user_id, change, kind, can_pay, starts_on, ends_on, purpose, authorized_by, note, actor_id) values ($1,$2,$3,'withdraw',$4,$5,$6,$7,$8,$9,$10,$11)`,
      [x.p.tenantId, id, b.userId, g.kind, g.can_pay, g.s, yesterday, g.purpose, g.authorized_by, reason, x.p.userId]);
    await x.audit('household.withdraw', 'learner', id, { user: b.userId, reason });
    return { ok: true };
  });

  k.secure('post', '/learners/:id/emergency-contacts', [...staff], 'Add an emergency contact (name, relationship, phone) with a retention date', async (x) => {
    const id = uuid(x.param('id'), 'id'), b = await x.body(); await learnerOk(x, id);
    const phone = str(b.phone, 'phone', 5, 30);
    if (!/^[+\d][\d\s()-]{4,}$/.test(phone)) throw bad('phone must be a phone number');
    const retainUntil = isoDay(b.retainUntil, 'retainUntil');
    if (retainUntil <= todayIn(x.p.timezone)) throw bad('retainUntil must be a future date: keep contact details only as long as you need them');
    const r = await x.q.query('insert into emergency_contacts (tenant_id, learner_id, name, relationship, phone, retain_until, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [x.p.tenantId, id, str(b.name, 'name', 2, 120), str(b.relationship, 'relationship', 2, 60), phone, retainUntil, x.p.userId]);
    await x.audit('emergency_contact.add', 'learner', id);
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('post', '/emergency-contacts/:id/remove', [...staff], 'Remove an emergency contact and erase the phone number', async (x) => {
    const reason = str((await x.body()).reason, 'reason', 3, 200);
    const r = await x.q.query(`update emergency_contacts set removed_at = now(), removal_reason = $3, phone = null where id::text = $1 and tenant_id = $2 and removed_at is null returning learner_id`, [x.param('id'), x.p.tenantId, reason]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'No such emergency contact');
    await x.audit('emergency_contact.remove', 'learner', r.rows[0].learner_id);
    return { ok: true };
  });
}
