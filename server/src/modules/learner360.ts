import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, isoDay, shiftDay, str, todayIn, uuid } from '../validate.ts';

import { keepHistory, refuseStale } from './history.ts';

const CATEGORIES = ['academic', 'pastoral', 'attendance', 'family', 'other'];
const GENDERS = ['female', 'male', 'other', 'undisclosed'];

export function learner360Module(k: Kernel) {
  /** Staff see every learner; a teacher sees only learners in a class they are assigned to. */
  const visible = async (x: Ctx, id: string) => {
    const l = (await x.q.query(
      `select l.id, l.name, l.external_id as "studentId", l.archived from learners l
        where l.id = $1 and l.tenant_id = $2 and ($3 or exists (select 1 from enrollments e join class_teachers ct on ct.class_id = e.class_id where e.learner_id = l.id and ct.user_id = $4))`,
      [id, x.p.tenantId, x.staff, x.p.userId])).rows[0];
    if (!l) throw new ApiError(404, 'not_found', 'Learner not found, or not in a class you teach');
    return l as { id: string; name: string; studentId: string | null; archived: boolean };
  };

  k.secure('put', '/learners/:id/profile', ['owner', 'registrar'], 'Set profile details (date of birth, gender, address, previous school, medical alert)', async (x) => {
    const id = uuid(x.param('id'), 'id'), b = await x.body(); await visible(x, id);
    const dob = b.dob ? isoDay(b.dob, 'dob') : null;
    if (dob && dob > todayIn(x.p.timezone)) throw bad('dob cannot be in the future');
    const gender = b.gender ? String(b.gender) : null;
    if (gender && !GENDERS.includes(gender)) throw bad(`gender must be one of ${GENDERS.join(', ')}`);
    const opt = (v: unknown, f: string, max: number) => (v ? str(v, f, 1, max) : null);
    await refuseStale(x, 'learner_profiles', 'learner_id', id, b.expectedUpdatedAt);
    const save = await keepHistory(x, 'learner', id);
    await x.q.query(
      `insert into learner_profiles (learner_id, tenant_id, dob, gender, address, previous_school, medical_alert, updated_by) values ($1,$2,$3,$4,$5,$6,$7,$8)
       on conflict (learner_id) do update set dob = $3, gender = $4, address = $5, previous_school = $6, medical_alert = $7, updated_by = $8, updated_at = now()`,
      [id, x.p.tenantId, dob, gender, opt(b.address, 'address', 300), opt(b.previousSchool, 'previousSchool', 150), opt(b.medicalAlert, 'medicalAlert', 200), x.p.userId]);
    await save();
    await x.audit('learner.profile', 'learner', id);
    return { ok: true };
  });

  k.secure('post', '/learners/:id/notes', ['owner', 'registrar', 'teacher'], 'Add a staff note (append-only; never shown to families)', async (x) => {
    const id = uuid(x.param('id'), 'id'), b = await x.body(); await visible(x, id);
    const category = String(b.category ?? 'other');
    if (!CATEGORIES.includes(category)) throw bad(`category must be one of ${CATEGORIES.join(', ')}`);
    const r = await x.q.query('insert into learner_notes (tenant_id, learner_id, category, body, actor_id) values ($1,$2,$3,$4,$5) returning id', [x.p.tenantId, id, category, str(b.body, 'body', 1, 2000), x.p.userId]);
    await x.audit('learner.note', 'learner', id, { category });
    return x.c.json({ id: r.rows[0].id }, 201);
  });

  /** One page with everything about a learner. Money and notes are only shown to roles allowed to see them. */
  k.secure('get', '/learners/:id/360', ['owner', 'registrar', 'teacher'], 'Learner 360: profile, classes, attendance, fees, results, household and notes', async (x) => {
    const id = uuid(x.param('id'), 'id'), l = await visible(x, id), today = todayIn(x.p.timezone), from = shiftDay(today, -29);
    const profile = (await x.q.query(`select dob::text, gender, address, previous_school as "previousSchool", medical_alert as "medicalAlert", updated_at::text as "updatedAt" from learner_profiles where learner_id = $1`, [id])).rows[0] ?? null;
    const classes = (await x.q.query(`select c.id, c.name, y.name as year from enrollments e join classes c on c.id = e.class_id left join academic_years y on y.id = c.year_id where e.learner_id = $1 order by c.name`, [id])).rows;
    const att = (await x.q.query(
      `select status, count(*)::int as n from (select distinct on (day) day, status from attendance_events where learner_id = $1 and day between $2 and $3 order by day, id desc) z group by status`, [id, from, today])).rows;
    const attendance = { windowDays: 30, ...Object.fromEntries(['present', 'late', 'absent', 'excused'].map((s) => [s, att.find((a) => a.status === s)?.n ?? 0])) } as Record<string, number>;
    const guardians = (await x.q.query(`select u.id as "userId", u.name, u.email from guardianships g join users u on u.id = g.user_id where g.learner_id = $1 order by u.name`, [id])).rows;
    const reportCards = (await x.q.query(
      `select r.id, r.version, r.created_at as "issuedAt" from report_cards r where r.learner_id = $1 and not exists (select 1 from report_card_withdrawals w where w.report_card_id = r.id) order by r.created_at desc limit 5`, [id])).rows;
    const out: Record<string, unknown> = { learner: l, profile, classes, attendance, guardians, reportCards };
    if (x.staff) {
      const fees = (await x.q.query(
        `select i.currency, coalesce(sum(i.amount_minor), 0)::float8 as billed,
                coalesce(sum((select sum(p.amount_minor) from payments p where p.invoice_id = i.id and p.status = 'settled')), 0)::float8 as paid
           from invoices i where i.learner_id = $1 and not exists (select 1 from invoice_voids v where v.invoice_id = i.id) group by i.currency`, [id])).rows;
      out.fees = fees.map((f) => ({ currency: f.currency, billedMinor: f.billed, paidMinor: f.paid, dueMinor: Math.max(0, f.billed - f.paid) }));
    }
    out.notes = (await x.q.query(`select n.id, n.category, n.body, n.created_at as "at", u.name as actor from learner_notes n join users u on u.id = n.actor_id where n.learner_id = $1 order by n.id desc limit 50`, [id])).rows;
    await x.audit('learner.360.view', 'learner', id);
    return out;
  });
}
