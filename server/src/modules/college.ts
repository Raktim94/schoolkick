import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { stash } from './recycle.ts';
import { bad, str, uuid } from '../validate.ts';

const STAFF = ['owner', 'registrar'] as const;
const DEFAULT_SCALE = [['O', 10, true], ['A+', 9, true], ['A', 8, true], ['B+', 7, true], ['B', 6, true], ['C', 5, true], ['P', 4, true], ['F', 0, false]] as const;
const r2 = (n: number) => Math.round((n + 1e-9) * 100) / 100;

export function collegeModule(k: Kernel) {
  const scale = async (x: Ctx) => {
    const rows = (await x.q.query('select letter, points::float8 as points, passing from grade_scale where tenant_id = $1', [x.p.tenantId])).rows;
    return rows.length ? rows : DEFAULT_SCALE.map(([letter, points, passing]) => ({ letter, points, passing }));
  };
  k.secure('put', '/college/grade-scale', [...STAFF], 'Replace the grading scale (letter, points 0-10, passing). Existing grades keep the points they were given', async (x) => {
    const list = (await x.body()).scale as { letter: string; points: number; passing: boolean }[];
    if (!Array.isArray(list) || !list.length || list.length > 20 || list.some((g) => !g.letter || String(g.letter).length > 4 || !(g.points >= 0 && g.points <= 10) || typeof g.passing !== 'boolean')) throw bad('scale must list 1-20 entries with letter, points 0-10 and passing');
    // The scale being replaced is kept, so the change can be undone and nothing is silently overwritten.
    const had = Number((await x.q.query('select count(*)::int n from grade_scale where tenant_id = $1', [x.p.tenantId])).rows[0].n);
    const rec = had ? await stash(x, 'grade_scale', `Grading scale (${had} grades, replaced)`, { grade_scale: { col: 'tenant_id', val: x.p.tenantId } }) : null;
    await x.q.query('delete from grade_scale where tenant_id = $1', [x.p.tenantId]);
    for (const g of list) await x.q.query('insert into grade_scale (tenant_id, letter, points, passing) values ($1,$2,$3,$4)', [x.p.tenantId, String(g.letter), g.points, g.passing]);
    await x.audit('college.scale', 'tenant', x.p.tenantId);
    return { ok: true, ...(rec ?? {}) };
  });
  k.secure('get', '/college/grade-scale', ['owner', 'registrar', 'teacher'], 'The grading scale in use', async (x) => ({ scale: await scale(x) }));

  k.secure('post', '/college/programmes', [...STAFF], 'Create a programme with its length and credits required', async (x) => {
    const b = await x.body(), credits = Number(b.creditsRequired), terms = Number(b.durationTerms), maxCr = b.maxCreditsPerTerm === undefined ? 24 : Number(b.maxCreditsPerTerm);
    if (!(credits > 0) || !Number.isInteger(terms) || terms < 1 || !(maxCr > 0)) throw bad('creditsRequired, durationTerms and maxCreditsPerTerm must be positive');
    const r = await x.q.query('insert into programmes (tenant_id, name, duration_terms, credits_required, max_credits_per_term) values ($1,$2,$3,$4,$5) on conflict do nothing returning id', [x.p.tenantId, str(b.name, 'name', 1, 120), terms, credits, maxCr]);
    if (!r.rowCount) throw new ApiError(409, 'duplicate', 'A programme with that name exists');
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('post', '/college/courses', [...STAFF], 'Create a course; optionally attach it to a programme and list prerequisites', async (x) => {
    const b = await x.body(), credits = Number(b.credits);
    if (!(credits > 0 && credits <= 30)) throw bad('credits must be above 0');
    const c = await x.q.query('insert into courses (tenant_id, code, title, credits) values ($1,$2,$3,$4) on conflict do nothing returning id', [x.p.tenantId, str(b.code, 'code', 2, 20).toUpperCase(), str(b.title, 'title', 1, 150), credits]);
    if (!c.rowCount) throw new ApiError(409, 'duplicate', 'A course with that code exists');
    const id = c.rows[0].id as string;
    if (b.programmeId) {
      if (!['core', 'elective'].includes(String(b.kind))) throw bad('kind must be core or elective');
      const p = await x.q.query('insert into programme_courses (programme_id, course_id, tenant_id, kind, term_no) select p.id,$2,$3,$4,$5 from programmes p where p.id = $1 and p.tenant_id = $3', [uuid(b.programmeId, 'programmeId'), id, x.p.tenantId, b.kind, Number.isInteger(b.termNo) ? b.termNo : null]);
      if (!p.rowCount) throw new ApiError(404, 'not_found', 'Programme not found');
    }
    for (const code of Array.isArray(b.prerequisites) ? b.prerequisites : []) {
      const r = await x.q.query('insert into course_prerequisites (course_id, requires_course_id, tenant_id) select $1, c.id, $3 from courses c where c.code = $2 and c.tenant_id = $3 and c.id <> $1', [id, String(code).toUpperCase(), x.p.tenantId]);
      if (!r.rowCount) throw bad(`Unknown prerequisite course ${code}. Create it first.`);
    }
    await x.audit('course.create', 'course', id);
    return x.c.json({ id }, 201);
  });
  k.secure('get', '/college/courses', ['owner', 'registrar', 'teacher'], 'Courses with prerequisites and programmes', async (x) => ({
    courses: (await x.q.query(
      `select c.id, c.code, c.title, c.credits::float8 as credits,
              coalesce((select array_agg(p.code order by p.code) from course_prerequisites q join courses p on p.id = q.requires_course_id where q.course_id = c.id), '{}') as prerequisites,
              coalesce((select jsonb_agg(jsonb_build_object('programme', pr.name, 'kind', pc.kind, 'termNo', pc.term_no)) from programme_courses pc join programmes pr on pr.id = pc.programme_id where pc.course_id = c.id), '[]') as programmes
         from courses c where c.tenant_id = $1 order by c.code`, [x.p.tenantId])).rows,
  }));
  k.secure('get', '/college/programmes', ['owner', 'registrar', 'teacher'], 'Programmes', async (x) => ({
    programmes: (await x.q.query('select id, name, duration_terms as "durationTerms", credits_required::float8 as "creditsRequired", max_credits_per_term::float8 as "maxCreditsPerTerm" from programmes where tenant_id = $1 order by name', [x.p.tenantId])).rows,
  }));
  k.secure('post', '/learners/:id/programme', [...STAFF], 'Enrol a learner in a programme', async (x) => {
    const r = await x.q.query(`insert into learner_programmes (learner_id, tenant_id, programme_id) select l.id, $2, p.id from learners l, programmes p where l.id::text = $1 and l.tenant_id = $2 and p.id = $3 and p.tenant_id = $2
      on conflict (learner_id) do update set programme_id = excluded.programme_id returning learner_id`, [x.param('id'), x.p.tenantId, uuid((await x.body()).programmeId, 'programmeId')]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Learner or programme not found');
    await x.audit('programme.enrol', 'learner', x.param('id'));
    return { ok: true };
  });

  k.secure('post', '/college/sections', [...STAFF], 'Open a section of a course in a term with a seat limit', async (x) => {
    const b = await x.body(), cap = Number(b.capacity);
    if (!Number.isInteger(cap) || cap < 1 || cap > 2000) throw bad('capacity must be a whole number of seats');
    const r = await x.q.query(`insert into sections (tenant_id, course_id, term_id, code, teacher_id, capacity) select $1, c.id, t.id, $4, $5, $6 from courses c, terms t where c.id = $2 and c.tenant_id = $1 and t.id = $3 and t.tenant_id = $1 on conflict do nothing returning id`,
      [x.p.tenantId, uuid(b.courseId, 'courseId'), uuid(b.termId, 'termId'), str(b.code ?? 'A', 'code', 1, 10), b.teacherId ? uuid(b.teacherId, 'teacherId') : null, cap]);
    if (!r.rowCount) throw new ApiError(409, 'conflict', 'Course or term not found, or that section already exists');
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/college/sections', ['owner', 'registrar', 'teacher'], 'Sections with seats taken (teachers: their own)', async (x) => ({
    sections: (await x.q.query(
      `select s.id, c.code, c.title, c.credits::float8 as credits, s.code as section, t.name as term, s.term_id as "termId", s.capacity, u.name as teacher,
              (select count(*)::int from registrations r where r.section_id = s.id and r.state = 'registered') as taken
         from sections s join courses c on c.id = s.course_id join terms t on t.id = s.term_id left join users u on u.id = s.teacher_id
        where s.tenant_id = $1 and ($2 or s.teacher_id = $3) order by t.starts_on desc, c.code`, [x.p.tenantId, x.staff, x.p.userId])).rows,
  }));

  /** A learner's latest grade per course (a retake replaces an earlier attempt). */
  const history = async (x: Ctx, learnerId: string) => (await x.q.query(
    `select distinct on (c.id) c.id as "courseId", c.code, c.title, c.credits::float8 as credits, t.name as term, t.starts_on::text as "termStart", t.id as "termId", g.letter, g.points::float8 as points, g.passing
       from registrations r join sections s on s.id = r.section_id join courses c on c.id = s.course_id join terms t on t.id = s.term_id
       join lateral (select letter, points, passing from course_results where registration_id = r.id order by id desc limit 1) g on true
      where r.learner_id = $1 and r.tenant_id = $2 order by c.id, t.starts_on desc`, [learnerId, x.p.tenantId])).rows;

  k.secure('post', '/college/sections/:id/register', [...STAFF], 'Register a learner: seat, prerequisites and the term credit limit are all checked', async (x) => {
    const lid = uuid((await x.body()).learnerId, 'learnerId');
    const s = (await x.q.query(`select s.id, s.course_id, s.term_id, s.capacity, c.credits::float8 as credits, c.code from sections s join courses c on c.id = s.course_id where s.id::text = $1 and s.tenant_id = $2`, [x.param('id'), x.p.tenantId])).rows[0];
    if (!s) throw new ApiError(404, 'not_found', 'Section not found');
    await x.q.query('select pg_advisory_xact_lock(hashtext($1))', ['section:' + s.id]); // serialise seat counting so two requests cannot both take the last seat
    const prog = (await x.q.query('select p.max_credits_per_term::float8 as mx from learner_programmes lp join programmes p on p.id = lp.programme_id where lp.learner_id = $1', [lid])).rows[0];
    if (!prog) throw new ApiError(409, 'no_programme', 'Enrol the learner in a programme first');
    const done = new Set((await history(x, lid)).filter((h) => h.passing).map((h) => h.courseId));
    const missing = (await x.q.query('select c.code, c.id from course_prerequisites q join courses c on c.id = q.requires_course_id where q.course_id = $1', [s.course_id])).rows.filter((p) => !done.has(p.id));
    if (missing.length) throw new ApiError(409, 'prerequisites', `Prerequisites not passed: ${missing.map((m) => m.code).join(', ')}`);
    const taken = (await x.q.query(`select count(*)::int n from registrations where section_id = $1 and state = 'registered'`, [s.id])).rows[0].n;
    if (taken >= s.capacity) throw new ApiError(409, 'full', 'This section is full');
    const load = (await x.q.query(`select coalesce(sum(c.credits), 0)::float8 as cr from registrations r join sections q on q.id = r.section_id join courses c on c.id = q.course_id where r.learner_id = $1 and q.term_id = $2 and r.state = 'registered'`, [lid, s.term_id])).rows[0].cr;
    if (load + s.credits > prog.mx) throw new ApiError(409, 'credit_limit', `That would be ${load + s.credits} credits this term; the limit is ${prog.mx}`);
    const r = await x.q.query(`insert into registrations (tenant_id, section_id, learner_id) values ($1,$2,$3) on conflict (section_id, learner_id) do update set state = 'registered' where registrations.state = 'dropped' returning id`, [x.p.tenantId, s.id, lid]);
    if (!r.rowCount) throw new ApiError(409, 'duplicate', 'Already registered');
    await x.audit('course.register', 'learner', lid, { section: s.id });
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('post', '/college/registrations/:id/drop', [...STAFF], 'Drop a registration (not once a grade exists)', async (x) => {
    if ((await x.q.query('select 1 from course_results where registration_id::text = $1', [x.param('id')])).rowCount) throw new ApiError(409, 'graded', 'This course already has a grade');
    const r = await x.q.query(`update registrations set state = 'dropped' where id::text = $1 and tenant_id = $2 and state = 'registered' returning id`, [x.param('id'), x.p.tenantId]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'No active registration');
    return { ok: true };
  });

  k.secure('get', '/college/sections/:id/roster', ['owner', 'registrar', 'teacher'], 'Registered learners with their grade', async (x) => {
    const s = (await x.q.query('select teacher_id from sections where id::text = $1 and tenant_id = $2', [x.param('id'), x.p.tenantId])).rows[0];
    if (!s || (!x.staff && s.teacher_id !== x.p.userId)) throw new ApiError(404, 'not_found', 'Section not found');
    return { roster: (await x.q.query(`select r.id as "registrationId", l.id as "learnerId", l.name, g.letter from registrations r join learners l on l.id = r.learner_id left join lateral (select letter from course_results where registration_id = r.id order by id desc limit 1) g on true where r.section_id::text = $1 and r.state = 'registered' order by l.name`, [x.param('id')])).rows };
  });
  k.secure('put', '/college/sections/:id/grades', ['owner', 'registrar', 'teacher'], 'Record final grades (the section’s teacher or staff). A change needs a reason and keeps the old grade in history', async (x) => {
    const s = (await x.q.query('select teacher_id from sections where id::text = $1 and tenant_id = $2', [x.param('id'), x.p.tenantId])).rows[0];
    if (!s || (!x.staff && s.teacher_id !== x.p.userId)) throw new ApiError(404, 'not_found', 'Section not found');
    const sc = new Map((await scale(x)).map((g: any) => [g.letter, g])), entries = (await x.body()).entries;
    if (!Array.isArray(entries) || !entries.length || entries.length > 500) throw bad('entries must contain 1-500 rows');
    let saved = 0;
    for (const e of entries) {
      const g = sc.get(String(e.letter)); if (!g) throw bad(`Unknown grade ${e.letter}`);
      const reg = (await x.q.query(`select id from registrations where section_id::text = $1 and learner_id = $2 and state = 'registered'`, [x.param('id'), uuid(e.learnerId, 'learnerId')])).rows[0];
      if (!reg) throw bad('Learner is not registered in this section');
      const cur = (await x.q.query('select letter from course_results where registration_id = $1 order by id desc limit 1', [reg.id])).rows[0];
      if (cur?.letter === e.letter) continue;
      const reason = cur ? str(e.reason, 'reason', 3, 300) : null;
      await x.q.query('insert into course_results (tenant_id, registration_id, letter, points, passing, reason, actor_id) values ($1,$2,$3,$4,$5,$6,$7)', [x.p.tenantId, reg.id, g.letter, g.points, g.passing, reason, x.p.userId]);
      if (cur) await x.audit('grade.change', 'registration', reg.id, { from: cur.letter, to: g.letter, reason });
      saved++;
    }
    return { saved };
  });

  const summary = (rows: Awaited<ReturnType<typeof history>>) => {
    const by = new Map<string, typeof rows>();
    for (const r of rows) by.set(r.term, [...(by.get(r.term) ?? []), r]);
    const sum = (list: typeof rows) => { const cr = list.reduce((p, c) => p + c.credits, 0); return cr ? r2(list.reduce((p, c) => p + c.credits * c.points, 0) / cr) : null; };
    return { terms: [...by].sort((a, b) => a[1][0]!.termStart.localeCompare(b[1][0]!.termStart)).map(([term, list]) => ({ term, gpa: sum(list), creditsAttempted: list.reduce((p, c) => p + c.credits, 0), courses: list })),
      cgpa: sum(rows), creditsEarned: rows.filter((r) => r.passing).reduce((p, c) => p + c.credits, 0), backlogs: rows.filter((r) => !r.passing).map((r) => ({ code: r.code, title: r.title, letter: r.letter, term: r.term })) };
  };
  const learnerView = async (x: Ctx, id: string) => {
    const ok = x.staff || (await x.q.query('select 1 from guardianships where user_id = $1 and learner_id::text = $2', [x.p.userId, id])).rowCount;
    const l = ok ? (await x.q.query('select id, name, external_id as "studentId" from learners where id::text = $1 and tenant_id = $2', [id, x.p.tenantId])).rows[0] : null;
    if (!l) throw new ApiError(404, 'not_found', 'Learner not found');
    return l;
  };
  k.secure('get', '/learners/:id/transcript', ['owner', 'registrar', 'guardian'], 'Transcript: grades by term, GPA, CGPA, credits and backlogs (each view is audited)', async (x) => {
    const l = await learnerView(x, x.param('id')), h = await history(x, l.id);
    await x.audit('transcript.view', 'learner', l.id);
    return { learner: l, ...summary(h), note: 'A retaken course counts once, with its latest grade.' };
  });
  k.secure('get', '/learners/:id/degree-audit', ['owner', 'registrar', 'guardian'], 'Degree audit: what is complete, what remains, credits against the requirement', async (x) => {
    const l = await learnerView(x, x.param('id'));
    const prog = (await x.q.query('select p.id, p.name, p.credits_required::float8 as req from learner_programmes lp join programmes p on p.id = lp.programme_id where lp.learner_id = $1', [l.id])).rows[0];
    if (!prog) throw new ApiError(409, 'no_programme', 'Not enrolled in a programme');
    const h = await history(x, l.id), passed = new Set(h.filter((r) => r.passing).map((r) => r.courseId));
    const reqs = (await x.q.query('select c.id, c.code, c.title, c.credits::float8 as credits, pc.kind from programme_courses pc join courses c on c.id = pc.course_id where pc.programme_id = $1 order by c.code', [prog.id])).rows;
    const core = reqs.filter((r) => r.kind === 'core'), earned = h.filter((r) => r.passing).reduce((p, c) => p + c.credits, 0);
    const remainingCore = core.filter((r) => !passed.has(r.id));
    return { learner: l, programme: prog.name, creditsRequired: prog.req, creditsEarned: earned, creditsRemaining: Math.max(0, prog.req - earned), coreRemaining: remainingCore, coreComplete: core.length - remainingCore.length, coreTotal: core.length, eligibleToGraduate: remainingCore.length === 0 && earned >= prog.req };
  });
}
