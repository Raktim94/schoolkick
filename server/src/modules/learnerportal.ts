import { hashPassword } from '../auth.ts';
import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, email, password, shiftDay, str, todayIn, uuid } from '../validate.ts';

export const MIN_AGE_WITHOUT_CONSENT = 13;
export const ageOn = (dob: string, today: string) => { const [y, m, d] = dob.split('-').map(Number), [ty, tm, td] = today.split('-').map(Number); return ty! - y! - (tm! < m! || (tm === m && td! < d!) ? 1 : 0); };

export function learnerPortalModule(k: Kernel) {
  /** The learner this signed-in learner account belongs to. Everything under /learner/* is scoped through it. */
  const self = async (x: Ctx) => {
    const r = (await x.q.query(`select l.id, l.name, l.external_id as "studentId" from learner_accounts a join learners l on l.id = a.learner_id where a.user_id = $1 and a.revoked_at is null`, [x.p.userId])).rows[0];
    if (!r) throw new ApiError(403, 'forbidden', 'This learner account is switched off');
    return r as { id: string; name: string; studentId: string | null };
  };

  k.secure('post', '/learners/:id/portal-account', ['owner', 'registrar'], 'Create a sign-in for a learner. Under 13, or with no date of birth, a linked guardian must have consented', async (x) => {
    const id = uuid(x.param('id'), 'id'), b = await x.body();
    const l = (await x.q.query('select l.id, l.name, p.dob::text as dob from learners l left join learner_profiles p on p.learner_id = l.id where l.id = $1 and l.tenant_id = $2 and not l.archived', [id, x.p.tenantId])).rows[0];
    if (!l) throw new ApiError(404, 'not_found', 'Learner not found');
    if ((await x.q.query('select 1 from learner_accounts where learner_id = $1 and revoked_at is null', [id])).rowCount) throw new ApiError(409, 'duplicate', 'This learner already has a sign-in');
    const needsConsent = !l.dob || ageOn(l.dob, todayIn(x.p.timezone)) < MIN_AGE_WITHOUT_CONSENT;
    let consentBy: string | null = null;
    if (needsConsent) {
      consentBy = b.guardianConsentUserId ? uuid(b.guardianConsentUserId, 'guardianConsentUserId') : null;
      if (!consentBy || !(await x.q.query('select 1 from guardianships where user_id = $1 and learner_id = $2', [consentBy, id])).rowCount)
        throw new ApiError(409, 'consent_required', `A linked guardian must consent first: ${l.dob ? `this learner is under ${MIN_AGE_WITHOUT_CONSENT}` : 'no date of birth is recorded'}.`);
    }
    const u = await x.q.query(`insert into users (tenant_id, email, name, pw_hash, roles) values ($1,$2,$3,$4,'{learner}') on conflict (tenant_id, email) do nothing returning id`, [x.p.tenantId, email(b.email), l.name, await hashPassword(password(b.password))]);
    if (!u.rowCount) throw new ApiError(409, 'duplicate', 'That email is already used by another account');
    await x.q.query('insert into learner_accounts (user_id, learner_id, tenant_id, consent_by, consent_at, created_by) values ($1,$2,$3,$4,$5,$6)', [u.rows[0].id, id, x.p.tenantId, consentBy, consentBy ? new Date() : null, x.p.userId]);
    await x.audit('learner.portal.create', 'learner', id, { consent: !!consentBy });
    return x.c.json({ userId: u.rows[0].id, needsConsent }, 201);
  });
  /** A guardian (or staff) can switch the account off; sign-in stops at once. */
  k.secure('post', '/learners/:id/portal-revoke', ['owner', 'registrar', 'guardian'], 'Switch off a learner’s sign-in', async (x) => {
    const id = uuid(x.param('id'), 'id');
    if (!x.staff && !(await x.q.query('select 1 from guardianships where user_id = $1 and learner_id = $2', [x.p.userId, id])).rowCount) throw new ApiError(404, 'not_found', 'Not found');
    const r = await x.q.query('update learner_accounts set revoked_at = now(), revoked_by = $3 where learner_id = $1 and tenant_id = $2 and revoked_at is null returning user_id', [id, x.p.tenantId, x.p.userId]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'No active learner sign-in');
    await x.q.query('update users set active = false where id = $1', [r.rows[0].user_id]);
    await x.audit('learner.portal.revoke', 'learner', id);
    return { ok: true };
  });

  k.secure('get', '/learner/me', ['learner'], 'My profile, classes, attendance and results', async (x) => {
    const l = await self(x), today = todayIn(x.p.timezone);
    const classes = (await x.q.query('select c.id, c.name from enrollments e join classes c on c.id = e.class_id where e.learner_id = $1 order by c.name', [l.id])).rows;
    const att = (await x.q.query(`select day::text, status from (select distinct on (day) day, status from attendance_events where learner_id = $1 and day >= $2 order by day, id desc) z order by day desc`, [l.id, shiftDay(today, -29)])).rows;
    const results = (await x.q.query(`select r.id, r.version, r.created_at as "issuedAt", r.data from report_cards r where r.learner_id = $1 and not exists (select 1 from report_card_withdrawals w where w.report_card_id = r.id) order by r.created_at desc limit 5`, [l.id])).rows;
    return { learner: l, classes, attendance: att, reportCards: results };
  });
  k.secure('get', '/learner/homework', ['learner'], 'Homework for my classes with my status', async (x) => {
    const l = await self(x);
    return { homework: (await x.q.query(
      `select h.id, h.title, h.details, h.link, h.due_on::text as "dueOn", c.name as class, s.name as subject, (select status from homework_status hs where hs.homework_id = h.id and hs.learner_id = $1 order by id desc limit 1) as status
         from enrollments e join homework h on h.class_id = e.class_id join classes c on c.id = h.class_id left join subjects s on s.id = h.subject_id where e.learner_id = $1 and h.due_on >= current_date - 14 order by h.due_on`, [l.id])).rows };
  });
  k.secure('get', '/learner/notices', ['learner'], 'Notices for my classes', async (x) => {
    const l = await self(x);
    return { announcements: (await x.q.query(
      `select a.id, a.title, a.body, a.published_at as "publishedAt" from announcements a where a.tenant_id = $1 and a.state = 'published' and (a.audience->>'kind' = 'all' or exists (
         select 1 from enrollments e where e.learner_id = $2 and e.class_id::text in (select jsonb_array_elements_text(a.audience->'classIds')))) order by a.published_at desc limit 50`, [x.p.tenantId, l.id])).rows };
  });
  k.secure('get', '/learner/timetable', ['learner'], 'My week', async (x) => {
    const l = await self(x), wd = (d: string) => ((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7) + 1, today = todayIn(x.p.timezone);
    return { today, lessons: (await x.q.query(
      `select s.weekday, p.name as period, to_char(p.starts_at, 'HH24:MI') as "startsAt", sub.name as subject, u.name as teacher, r.name as room
         from enrollments e join timetable_slots s on s.class_id = e.class_id and s.ended_on is null join periods p on p.id = s.period_id left join subjects sub on sub.id = s.subject_id join users u on u.id = s.teacher_id left join rooms r on r.id = s.room_id
        where e.learner_id = $1 order by s.weekday, p.ordinal`, [l.id])).rows, todayWeekday: wd(today) };
  });
}
