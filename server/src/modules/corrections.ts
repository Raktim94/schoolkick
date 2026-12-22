/**
 * Everyday corrections: people who leave, and fixing or removing things entered by mistake (docs/ux-audit-2027.md).
 * History that must stay (attendance, marks, money, published notices) is never rewritten here.
 */
import { hashPassword, ROLES } from '../auth.ts';
import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, email, isoDay, password, str, todayIn, uuid } from '../validate.ts';
import { stash } from './recycle.ts';

const OFFICE = ['owner', 'registrar'] as const;
const STAFF = ['owner', 'registrar', 'teacher'] as const;
const opt = (v: unknown, field: string, max: number, min = 1) => (v ? str(v, field, min, max) : null);
const gone = (what: string) => new ApiError(404, 'not_found', `${what} not found`);

export function correctionsModule(k: Kernel) {
  /* ---------- accounts (owner) ---------- */
  const account = async (x: Ctx) => {
    const u = (await x.q.query('select id, name, email, roles, active from users where id::text = $1 and tenant_id = $2', [x.param('id'), x.p.tenantId])).rows[0];
    if (!u) throw gone('Person');
    if (u.roles.includes('learner')) throw new ApiError(409, 'learner_account', 'A learner sign-in is managed from the learner’s page');
    return u as { id: string; name: string; email: string; roles: string[]; active: boolean };
  };
  const otherOwner = async (x: Ctx, id: string) => !!(await x.q.query(`select 1 from users where tenant_id = $1 and active and 'owner' = any(roles) and id <> $2`, [x.p.tenantId, id])).rowCount;
  const signOut = (x: Ctx, id: string) => x.q.query('delete from sessions where user_id = $1', [id]);

  k.secure('post', '/users/:id/update', ['owner'], 'Correct a person’s name, email or roles', async (x) => {
    const u = await account(x), b = await x.body();
    const name = str(b.name, 'name', 2, 120), mail = email(b.email);
    const roles = Array.isArray(b.roles) ? [...new Set(b.roles as string[])] : u.roles;
    if (!roles.length || !roles.every((r) => (ROLES as readonly string[]).includes(r)) || roles.includes('learner')) throw bad('roles must be a non-empty list of staff or parent roles');
    if (u.roles.includes('owner') && !roles.includes('owner') && (u.id === x.p.userId || !(await otherOwner(x, u.id)))) throw new ApiError(409, 'last_owner', 'You cannot remove your own administrator role, or the last one');
    if ((await x.q.query('select 1 from users where tenant_id = $1 and email = $2 and id <> $3', [x.p.tenantId, mail, u.id])).rowCount) throw new ApiError(409, 'duplicate', 'A user with this email already exists');
    await x.q.query('update users set name = $2, email = $3, roles = $4 where id = $1', [u.id, name, mail, roles]);
    if (mail !== u.email || roles.join() !== u.roles.join()) await signOut(x, u.id);
    if (u.id === x.p.userId && mail !== u.email) await x.audit('user.own_email', 'user', u.id);
    await x.audit('user.update', 'user', u.id, { roles });
    return { ok: true };
  });

  k.secure('post', '/users/:id/password', ['owner'], 'Set a temporary password for someone who cannot reset it by email', async (x) => {
    const u = await account(x);
    if (u.id === x.p.userId) throw new ApiError(409, 'self', 'Change your own password under Security');
    await x.q.query('update users set pw_hash = $2 where id = $1', [u.id, await hashPassword(password((await x.body()).password))]);
    await signOut(x, u.id);
    await x.audit('user.password_set', 'user', u.id);
    return { ok: true };
  });

  k.secure('post', '/users/:id/active', ['owner'], 'Switch an account off (they are signed out at once) or on again', async (x) => {
    const u = await account(x), active = (await x.body()).active === true;
    if (!active && u.id === x.p.userId) throw new ApiError(409, 'self', 'You cannot switch off your own account');
    if (!active && u.roles.includes('owner') && !(await otherOwner(x, u.id))) throw new ApiError(409, 'last_owner', 'The last administrator cannot be switched off');
    await x.q.query('update users set active = $2 where id = $1', [u.id, active]);
    if (!active) await signOut(x, u.id);
    await x.audit(active ? 'user.activate' : 'user.deactivate', 'user', u.id);
    return { ok: true };
  });

  /* ---------- learners ---------- */
  const learner = async (x: Ctx) => {
    const l = (await x.q.query('select id, name, archived, left_on from learners where id::text = $1 and tenant_id = $2', [x.param('id'), x.p.tenantId])).rows[0];
    if (!l) throw gone('Learner');
    return l as { id: string; name: string; archived: boolean; left_on: string | null };
  };

  k.secure('post', '/learners/:id/update', [...OFFICE], 'Correct a learner’s name or student ID', async (x) => {
    const l = await learner(x), b = await x.body(), name = str(b.name, 'name', 2, 120), ext = opt(b.externalId, 'externalId', 64);
    if (ext && (await x.q.query('select 1 from learners where tenant_id = $1 and external_id = $2 and id <> $3', [x.p.tenantId, ext, l.id])).rowCount) throw new ApiError(409, 'duplicate', 'A learner with this student ID already exists');
    await x.q.query('update learners set name = $2, external_id = $3 where id = $1', [l.id, name, ext]);
    await x.audit('learner.update', 'learner', l.id);
    return { ok: true };
  });

  k.secure('post', '/learners/:id/leave', [...OFFICE], 'Record that a learner has left: off registers and new fee runs, history and unpaid fees kept', async (x) => {
    const l = await learner(x), b = await x.body();
    if (l.archived) throw new ApiError(409, 'already_left', 'This learner has already left');
    const leftOn = b.leftOn ? isoDay(b.leftOn, 'leftOn') : todayIn(x.p.timezone), reason = str(b.reason, 'reason', 3, 300);
    if (leftOn > todayIn(x.p.timezone)) throw bad('leftOn cannot be in the future');
    const classes = (await x.q.query('select c.name from enrollments e join classes c on c.id = e.class_id where e.learner_id = $1 order by 1', [l.id])).rows.map((r) => r.name as string);
    await x.q.query('update learners set archived = true, left_on = $2, left_reason = $3 where id = $1', [l.id, leftOn, reason]);
    await x.q.query('delete from enrollments where learner_id = $1', [l.id]);
    const account = (await x.q.query('update learner_accounts set revoked_at = now(), revoked_by = $2 where learner_id = $1 and revoked_at is null returning user_id', [l.id, x.p.userId])).rows[0];
    if (account) { await x.q.query('update users set active = false where id = $1', [account.user_id]); await signOut(x, account.user_id); }
    // What still needs a person: money owed and books out.
    const due = (await x.q.query(
      `select i.currency, sum(i.amount_minor - coalesce((select sum(y.amount_minor) from payments y where y.invoice_id = i.id and y.status = 'settled'), 0)
                                             + coalesce((select sum(r.amount_minor) from refunds r join payments p on p.id = r.payment_id where p.invoice_id = i.id), 0))::float8 as "dueMinor"
         from invoices i where i.learner_id = $1 and not exists (select 1 from invoice_voids v where v.invoice_id = i.id) group by i.currency`, [l.id])).rows.filter((r) => r.dueMinor > 0);
    const books = (await x.q.query('select count(*)::int n from library_loans where learner_id = $1 and returned_on is null', [l.id])).rows[0].n as number;
    await x.audit('learner.leave', 'learner', l.id, { leftOn, classes });
    return { ok: true, classes, due, booksOut: books };
  });

  k.secure('post', '/learners/:id/return', [...OFFICE], 'Re-admit a learner who had left, optionally into a class', async (x) => {
    const l = await learner(x), b = await x.body();
    if (!l.archived || !l.left_on) throw new ApiError(409, 'not_left', 'This learner has not left');
    await x.q.query('update learners set archived = false, left_on = null, left_reason = null where id = $1', [l.id]);
    if (b.classId) {
      const r = await x.q.query('insert into enrollments (tenant_id, class_id, learner_id) select $1, c.id, $3 from classes c where c.id = $2 and c.tenant_id = $1 returning class_id', [x.p.tenantId, uuid(b.classId, 'classId'), l.id]);
      if (!r.rowCount) throw gone('Class');
    }
    await x.audit('learner.return', 'learner', l.id);
    return { ok: true };
  });

  k.secure('get', '/learners/left', [...OFFICE], 'Learners who have left, newest first', async (x) => ({
    learners: (await x.q.query(`select id, name, external_id, left_on::text as "leftOn", left_reason as reason from learners where tenant_id = $1 and archived and left_on is not null order by left_on desc, name limit 500`, [x.p.tenantId])).rows,
  }));

  /* ---------- classes ---------- */
  const klass = async (x: Ctx) => {
    const c = (await x.q.query('select id, name from classes where id::text = $1 and tenant_id = $2', [x.param('id'), x.p.tenantId])).rows[0];
    if (!c) throw gone('Class');
    return c as { id: string; name: string };
  };
  k.secure('get', '/classes/:id/members', [...OFFICE], 'Teachers and learners of one class', async (x) => {
    const c = await klass(x);
    return {
      teachers: (await x.q.query('select u.id, u.name from class_teachers t join users u on u.id = t.user_id where t.class_id = $1 order by u.name', [c.id])).rows,
      learners: (await x.q.query('select l.id, l.name from enrollments e join learners l on l.id = e.learner_id where e.class_id = $1 and not l.archived order by l.name', [c.id])).rows,
    };
  });
  k.secure('post', '/classes/:id/rename', [...OFFICE], 'Rename a class', async (x) => {
    const c = await klass(x), name = str((await x.body()).name, 'name', 1, 120);
    await x.q.query('update classes set name = $2 where id = $1', [c.id, name]);
    await x.audit('class.rename', 'class', c.id, { from: c.name });
    return { ok: true };
  });
  k.secure('post', '/classes/:id/teachers/remove', [...OFFICE], 'Take a teacher off a class', async (x) => {
    const c = await klass(x);
    const r = await x.q.query('delete from class_teachers where class_id = $1 and user_id = $2', [c.id, uuid((await x.body()).userId, 'userId')]);
    if (!r.rowCount) throw gone('Teacher in this class');
    await x.audit('class.remove_teacher', 'class', c.id);
    return { ok: true };
  });
  k.secure('post', '/classes/:id/enrollments/remove', [...OFFICE], 'Take a learner out of a class (with Undo)', async (x) => {
    const c = await klass(x), id = uuid((await x.body()).learnerId, 'learnerId');
    const l = (await x.q.query('select l.name from enrollments e join learners l on l.id = e.learner_id where e.class_id = $1 and e.learner_id = $2', [c.id, id])).rows[0];
    if (!l) throw gone('Learner in this class');
    const rec = await stash(x, 'enrollments', `${l.name} (${c.name})`, { enrollments: { col: '(learner_id::text || class_id::text)', val: id + c.id } });
    await x.q.query('delete from enrollments where class_id = $1 and learner_id = $2', [c.id, id]);
    await x.audit('class.unenroll', 'class', c.id);
    return { ok: true, ...rec };
  });
  k.secure('post', '/classes/:id/delete', [...OFFICE], 'Delete an empty class that has no records', async (x) => {
    const c = await klass(x);
    if ((await x.q.query('select 1 from enrollments where class_id = $1 limit 1', [c.id])).rowCount) throw new ApiError(409, 'not_empty', 'Move or remove its learners first');
    await x.q.query('savepoint del');
    try {
      await x.q.query('delete from class_teachers where class_id = $1', [c.id]);
      await x.q.query('delete from classes where id = $1', [c.id]);
    } catch (e: any) {
      if (e.code !== '23503') throw e;
      await x.q.query('rollback to savepoint del');
      throw new ApiError(409, 'has_records', 'This class has attendance, marks, homework or lessons, so it is kept. Rename it instead.');
    }
    await x.audit('class.delete', 'class', c.id, { name: c.name });
    return { ok: true };
  });

  /* ---------- homework, notices, events ---------- */
  const homeworkOf = async (x: Ctx) => {
    const h = (await x.q.query(`select h.id, h.title from homework h where h.id::text = $1 and h.tenant_id = $2 and ($3 or exists (select 1 from class_teachers ct where ct.class_id = h.class_id and ct.user_id = $4))`,
      [x.param('id'), x.p.tenantId, x.staff, x.p.userId])).rows[0];
    if (!h) throw gone('Homework');
    return h as { id: string; title: string };
  };
  const link = (v: unknown) => { const s = opt(v, 'link', 500, 8); if (s && !/^https?:\/\//.test(s)) throw bad('link must start with http:// or https://'); return s; };
  k.secure('post', '/homework/:id/update', [...STAFF], 'Correct homework you can see', async (x) => {
    const h = await homeworkOf(x), b = await x.body();
    await x.q.query('update homework set title = $2, details = $3, link = $4, due_on = $5 where id = $1', [h.id, str(b.title, 'title', 1, 150), opt(b.details, 'details', 2000), link(b.link), isoDay(b.dueOn, 'dueOn')]);
    await x.audit('homework.update', 'homework', h.id);
    return { ok: true };
  });
  k.secure('post', '/homework/:id/delete', [...STAFF], 'Delete homework set by mistake (with Undo)', async (x) => {
    const h = await homeworkOf(x);
    const rec = await stash(x, 'homework', h.title, { homework: { col: 'id', val: h.id }, homework_status: { col: 'homework_id', val: h.id } });
    await x.q.query('delete from homework_status where homework_id = $1', [h.id]);
    await x.q.query('delete from homework where id = $1', [h.id]);
    await x.audit('homework.delete', 'homework', h.id);
    return { ok: true, ...rec };
  });

  const draftOf = async (x: Ctx) => {
    const a = (await x.q.query('select id, title, state from announcements where id::text = $1 and tenant_id = $2 and ($3 or created_by = $4)', [x.param('id'), x.p.tenantId, x.staff, x.p.userId])).rows[0];
    if (!a) throw gone('Notice');
    if (a.state !== 'draft') throw new ApiError(409, 'published', 'Families have already been told. Publish a new notice with the correction.');
    return a as { id: string; title: string };
  };
  k.secure('post', '/announcements/:id/update', [...STAFF], 'Correct a draft notice', async (x) => {
    const a = await draftOf(x), b = await x.body();
    await x.q.query('update announcements set title = $2, body = $3 where id = $1', [a.id, str(b.title, 'title', 1, 150), str(b.body, 'body', 1, 4000)]);
    await x.audit('announcement.update', 'announcement', a.id);
    return { ok: true };
  });
  k.secure('post', '/announcements/:id/delete', [...STAFF], 'Delete a draft notice (with Undo)', async (x) => {
    const a = await draftOf(x);
    const rec = await stash(x, 'announcement', a.title, { announcements: { col: 'id', val: a.id } });
    await x.q.query('delete from announcements where id = $1', [a.id]);
    await x.audit('announcement.delete', 'announcement', a.id);
    return { ok: true, ...rec };
  });

  k.secure('post', '/events/:id/update', [...STAFF], 'Correct an event you created (staff: any)', async (x) => {
    const e = (await x.q.query('select id from school_events where id::text = $1 and tenant_id = $2 and ($3 or created_by = $4)', [x.param('id'), x.p.tenantId, x.staff, x.p.userId])).rows[0];
    if (!e) throw gone('Event');
    const b = await x.body(), startsOn = isoDay(b.startsOn, 'startsOn'), endsOn = b.endsOn ? isoDay(b.endsOn, 'endsOn') : startsOn;
    if (endsOn < startsOn) throw bad('endsOn cannot be before startsOn');
    const url = link(b.link);
    if (url && !url.startsWith('https://')) throw bad('link must start with https://');
    await x.q.query('update school_events set title = $2, details = $3, location = $4, link = $5, starts_on = $6, ends_on = $7 where id = $1',
      [e.id, str(b.title, 'title', 1, 150), opt(b.details, 'details', 2000), opt(b.location, 'location', 150), url, startsOn, endsOn]);
    await x.audit('event.update', 'event', e.id);
    return { ok: true };
  });

  /* ---------- terms, holidays, assessments, applications ---------- */
  for (const [path, table, what] of [['terms', 'terms', 'Term'], ['holidays', 'holidays', 'Holiday']] as const) {
    k.secure('post', `/academic/${path}/:id/delete`, [...OFFICE], `Remove a ${what.toLowerCase()} entered by mistake`, async (x) => {
      const r = (await x.q.query(`select t.id, y.status from ${table} t join academic_years y on y.id = t.year_id where t.id::text = $1 and t.tenant_id = $2`, [x.param('id'), x.p.tenantId])).rows[0];
      if (!r) throw gone(what);
      if (r.status === 'archived') throw new ApiError(409, 'archived', 'This year is archived and read-only');
      await x.q.query('savepoint del');
      try { await x.q.query(`delete from ${table} where id = $1`, [r.id]); } catch (e: any) {
        if (e.code !== '23503') throw e;
        await x.q.query('rollback to savepoint del');
        throw new ApiError(409, 'in_use', 'Marks already belong to this term, so it is kept');
      }
      await x.audit(`${path}.delete`, what.toLowerCase(), r.id);
      return { ok: true };
    });
  }

  const emptyAssessment = async (x: Ctx) => {
    const a = (await x.q.query('select a.id, a.name, a.state from assessments a where a.id::text = $1 and a.tenant_id = $2 and ($3 or exists (select 1 from class_teachers ct where ct.class_id = a.class_id and ct.user_id = $4))',
      [x.param('id'), x.p.tenantId, x.staff, x.p.userId])).rows[0];
    if (!a) throw gone('Assessment');
    if (a.state !== 'draft') throw new ApiError(409, 'not_draft', 'Only an assessment still being entered can be changed');
    return a as { id: string; name: string };
  };
  k.secure('post', '/assessments/:id/rename', [...STAFF], 'Rename an assessment that is still a draft', async (x) => {
    const a = await emptyAssessment(x);
    await x.q.query('update assessments set name = $2 where id = $1', [a.id, str((await x.body()).name, 'name', 1, 120)]);
    await x.audit('assessment.rename', 'assessment', a.id);
    return { ok: true };
  });
  k.secure('post', '/assessments/:id/delete', [...STAFF], 'Delete an assessment with no marks entered', async (x) => {
    const a = await emptyAssessment(x);
    if ((await x.q.query('select 1 from mark_entries where assessment_id = $1 limit 1', [a.id])).rowCount) throw new ApiError(409, 'has_marks', 'Marks have been entered, so it is kept');
    await x.q.query('delete from assessments where id = $1', [a.id]);
    await x.audit('assessment.delete', 'assessment', a.id, { name: a.name });
    return { ok: true };
  });

  k.secure('post', '/admissions/applications/:id/update', [...OFFICE], 'Correct an application before enrolment', async (x) => {
    const a = (await x.q.query('select id, state, erased_at from applications where id::text = $1 and tenant_id = $2', [x.param('id'), x.p.tenantId])).rows[0];
    if (!a) throw gone('Application');
    if (a.erased_at || a.state === 'enrolled') throw new ApiError(409, 'closed', 'This application is closed. Correct the learner’s record instead.');
    const b = await x.body(), child = str(b.childName, 'childName', 2, 120), mail = email(b.guardianEmail);
    try {
      await x.q.query(`update applications set child_name = $2, guardian_name = $3, guardian_email = $4, guardian_phone = coalesce($5, guardian_phone), child_dob = coalesce($6, child_dob), dedupe_key = $7 where id = $1`,
        [a.id, child, str(b.guardianName, 'guardianName', 2, 120), mail, opt(b.guardianPhone, 'guardianPhone', 30, 5), b.childDob ? isoDay(b.childDob, 'childDob') : null, `${child.toLowerCase().replace(/\s+/g, ' ')}|${mail}`]);
    } catch (e: any) { if (e.code === '23505') throw new ApiError(409, 'duplicate', 'This child already has a live application with that guardian in this programme.'); throw e; }
    await x.audit('admissions.update', 'application', a.id);
    return { ok: true };
  });
}
