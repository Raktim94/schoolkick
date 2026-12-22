import PDFDocument from 'pdfkit';
import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { parseCsv } from '../csv.ts';
import { gradeFor, roundHalfUp, subjectPercent } from '../grading.ts';
import type { Band } from '../grading.ts';
import { enqueueForGuardians } from '../notify.ts';
import { bad, str, uuid } from '../validate.ts';

const STATUSES = ['scored', 'absent', 'exempt', 'missing'];
type Asm = { id: string; class_id: string; subject_id: string; term_id: string | null; scheme_id: string; name: string; max_marks: string; weight: string; state: string };

export function marksModule(k: Kernel) {
  const staffRoles = ['owner', 'registrar'] as const;

  /** Staff, or a teacher assigned to the assessment's class. */
  const assessmentFor = async (x: Ctx, id: string): Promise<Asm> => {
    const a = (await x.q.query(
      `select a.* from assessments a where a.id::text = $1 and a.tenant_id = $2 and ($3 or exists (select 1 from class_teachers ct where ct.class_id = a.class_id and ct.user_id = $4))`,
      [id, x.p.tenantId, x.staff, x.p.userId])).rows[0];
    if (!a) throw new ApiError(404, 'not_found', 'Assessment not found, or you are not assigned to its class');
    return a;
  };

  k.secure('post', '/grading-schemes', [...staffRoles], 'Create a grading scheme (editing makes a new version)', async ({ q, p, body, audit, c }) => {
    const b = await body(), name = str(b.name, 'name', 1, 80);
    const bands = (Array.isArray(b.bands) ? b.bands : []) as Band[];
    if (!bands.length || bands.length > 20 || bands.some((x) => typeof x.min !== 'number' || x.min < 0 || x.min > 100 || typeof x.grade !== 'string' || !x.grade.trim() || x.grade.length > 10)) throw bad('bands need a grade and a minimum percentage between 0 and 100');
    if (!bands.some((x) => x.min === 0)) throw bad('include a band starting at 0 so every score has a grade');
    const v = (await q.query('select coalesce(max(version), 0) + 1 as v from grading_schemes where tenant_id = $1 and name = $2', [p.tenantId, name])).rows[0].v;
    const r = await q.query('insert into grading_schemes (tenant_id, name, version, bands, created_by) values ($1,$2,$3,$4,$5) returning id', [p.tenantId, name, v, JSON.stringify(bands), p.userId]);
    await audit('grading_scheme.create', 'grading_scheme', r.rows[0].id, { version: v });
    return c.json({ id: r.rows[0].id, version: v }, 201);
  });
  k.secure('get', '/grading-schemes', ['owner', 'registrar', 'teacher'], 'Grading schemes', async ({ q, p }) => ({
    schemes: (await q.query('select id, name, version, bands from grading_schemes where tenant_id = $1 order by name, version desc', [p.tenantId])).rows,
  }));
  k.secure('post', '/subjects', [...staffRoles], 'Add a subject', async ({ q, p, body, c }) => {
    const r = await q.query('insert into subjects (tenant_id, name) values ($1,$2) on conflict do nothing returning id', [p.tenantId, str((await body()).name, 'name', 1, 80)]);
    if (!r.rowCount) throw new ApiError(409, 'duplicate', 'That subject already exists');
    return c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/subjects', ['owner', 'registrar', 'teacher'], 'Subjects', async ({ q, p }) => ({ subjects: (await q.query('select id, name from subjects where tenant_id = $1 order by name', [p.tenantId])).rows }));

  k.secure('post', '/assessments', ['owner', 'registrar', 'teacher'], 'Create an assessment for a class and subject', async (x) => {
    const b = await x.body(), classId = uuid(b.classId, 'classId');
    const ok = (await x.q.query('select 1 from classes c where c.id = $1 and c.tenant_id = $2 and ($3 or exists (select 1 from class_teachers ct where ct.class_id = c.id and ct.user_id = $4))', [classId, x.p.tenantId, x.staff, x.p.userId])).rowCount;
    if (!ok) throw new ApiError(403, 'forbidden', 'You are not assigned to this class');
    const max = Number(b.maxMarks), weight = Number(b.weight);
    if (!(max > 0 && max <= 100000) || !(weight > 0 && weight <= 100)) throw bad('maxMarks must be above 0 and weight between 0 and 100');
    const r = await x.q.query(
      `insert into assessments (tenant_id, class_id, subject_id, term_id, scheme_id, name, max_marks, weight, created_by)
       select $1, $2, s.id, $5, g.id, $6, $7, $8, $9 from subjects s, grading_schemes g where s.id = $3 and s.tenant_id = $1 and g.id = $4 and g.tenant_id = $1 returning id`,
      [x.p.tenantId, classId, uuid(b.subjectId, 'subjectId'), uuid(b.schemeId, 'schemeId'), b.termId ? uuid(b.termId, 'termId') : null, str(b.name, 'name', 1, 120), max, weight, x.p.userId]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Subject or grading scheme not found');
    await x.audit('assessment.create', 'assessment', r.rows[0].id);
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/assessments', ['owner', 'registrar', 'teacher'], 'Assessments you can see', async ({ q, p, staff, qs }) => ({
    assessments: (await q.query(
      `select a.id, a.name, a.state, a.max_marks::float8 as "maxMarks", a.weight::float8 as weight, a.class_id as "classId", s.name as subject, c.name as class,
              (select count(distinct learner_id)::int from mark_entries m where m.assessment_id = a.id) as entered
         from assessments a join subjects s on s.id = a.subject_id join classes c on c.id = a.class_id
        where a.tenant_id = $1 and ($2 or exists (select 1 from class_teachers ct where ct.class_id = a.class_id and ct.user_id = $3)) and ($4::text is null or a.class_id::text = $4) order by a.created_at desc`, [p.tenantId, staff, p.userId, qs('classId') ?? null])).rows,
  }));

  /** Save entries. Teachers edit only while the sheet is a draft; after that staff can correct, always with a reason, and the sheet shows it. */
  const saveEntries = async (x: Ctx, a: Asm, entries: Record<string, unknown>[]) => {
    if (!entries.length || entries.length > 500) throw bad('entries must contain 1-500 rows');
    if (a.state !== 'draft' && !x.staff) throw new ApiError(403, 'locked', 'This sheet was submitted. Ask a registrar or administrator to correct it.');
    const max = Number(a.max_marks), afterRelease = a.state === 'released';
    let saved = 0;
    // Two people on one sheet: a screen says what each cell held when it was typed into (`was`), and a cell someone else has since changed is refused.
    await x.q.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`marks:${a.id}`]);
    for (const e of entries) {
      const learnerId = uuid(e.learnerId, 'learnerId'), status = String(e.status);
      if (!STATUSES.includes(status)) throw bad(`status must be one of ${STATUSES.join(', ')}`);
      const score = status === 'scored' ? Number(e.score) : null;
      if (status === 'scored' && !(Number.isFinite(score) && score! >= 0 && score! <= max)) throw bad(`score must be between 0 and ${max}`);
      if (!(await x.q.query('select 1 from enrollments where class_id = $1 and learner_id = $2', [a.class_id, learnerId])).rowCount) throw bad(`Learner ${learnerId} is not enrolled in this class`);
      const cur = (await x.q.query('select status, score::float8 as score from mark_entries where assessment_id = $1 and learner_id = $2 order by id desc limit 1', [a.id, learnerId])).rows[0];
      if (cur && cur.status === status && cur.score === score) continue;
      const was = e.was as { status?: unknown; score?: unknown } | null | undefined;
      if (was !== undefined && (was === null ? !!cur : cur?.status !== was.status || cur.score !== (was.score ?? null)))
        throw new ApiError(409, 'stale', 'Someone else changed a mark on this sheet while you were typing. Check it and type yours again.', { details: { learnerId } });
      const reason = cur && a.state !== 'draft' ? str(e.reason, 'reason', 3, 300) : null;
      const row = (await x.q.query('insert into mark_entries (tenant_id, assessment_id, learner_id, status, score, reason, after_release, actor_id) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id', [x.p.tenantId, a.id, learnerId, status, score, reason, afterRelease, x.p.userId])).rows[0];
      if (cur && a.state !== 'draft') await x.audit('marks.correct', 'mark_entry', String(row.id), { assessment: a.id, from: cur, to: { status, score }, reason, afterRelease });
      saved++;
    }
    return saved;
  };

  k.secure('get', '/assessments/:id/marks', ['owner', 'registrar', 'teacher'], 'Mark sheet: roster with current entries', async (x) => {
    const a = await assessmentFor(x, x.param('id'));
    const rows = (await x.q.query(
      `select l.id as "learnerId", l.name, l.external_id as "studentId", m.status, m.score::float8 as score
         from enrollments e join learners l on l.id = e.learner_id
         left join lateral (select status, score from mark_entries where assessment_id = $1 and learner_id = l.id order by id desc limit 1) m on true
        where e.class_id = $2 and not l.archived order by l.name`, [a.id, a.class_id])).rows;
    return { assessment: { id: a.id, name: a.name, state: a.state, maxMarks: Number(a.max_marks), weight: Number(a.weight) }, roster: rows };
  });
  k.secure('put', '/assessments/:id/marks', ['owner', 'registrar', 'teacher'], 'Enter or correct marks (corrections after submission need a reason)', async (x) => {
    const a = await assessmentFor(x, x.param('id')), b = await x.body();
    return { saved: await saveEntries(x, a, Array.isArray(b.entries) ? b.entries : []) };
  });
  // The working history: every entry ever made for the sheet, newest first, so a correction never hides what it replaced.
  k.secure('get', '/assessments/:id/marks/history', ['owner', 'registrar', 'teacher'], 'Every entry on a mark sheet with who made it, when and why (optionally for one learner)', async (x) => {
    const a = await assessmentFor(x, x.param('id')), lid = x.qs('learnerId');
    const rows = (await x.q.query(
      `select m.id, m.learner_id as "learnerId", l.name as learner, m.status, m.score::float8 as score, m.reason, m.after_release as "afterRelease", (m.reason is not null) as "afterSubmit", u.name as "by", m.created_at as at
         from mark_entries m join learners l on l.id = m.learner_id join users u on u.id = m.actor_id
        where m.assessment_id = $1 and m.tenant_id = $2 and ($3::text is null or m.learner_id::text = $3) order by m.id desc limit 500`, [a.id, x.p.tenantId, lid ?? null])).rows;
    return { entries: rows };
  });
  // CSV: student_id,status,score — checked completely before anything is saved; dryRun=1 (default) only reports.
  k.secure('post', '/assessments/:id/marks/csv', ['owner', 'registrar', 'teacher'], 'Validate (dryRun=1, default) or apply a marks CSV', async (x) => {
    const a = await assessmentFor(x, x.param('id')), dry = x.qs('dryRun') !== '0';
    const grid = parseCsv(await x.c.req.text()); const head = (grid.shift() ?? []).map((h) => h.trim().toLowerCase());
    const col = (n: string) => head.indexOf(n);
    if (col('student_id') < 0 || col('score') < 0) throw bad('CSV needs student_id and score columns (status is optional: scored, absent, exempt, missing)');
    const roster = new Map((await x.q.query('select l.id, l.external_id from enrollments e join learners l on l.id = e.learner_id where e.class_id = $1', [a.class_id])).rows.map((r) => [r.external_id as string, r.id as string]));
    const issues: { row: number; message: string }[] = [], entries: Record<string, unknown>[] = [], seen = new Set<string>(), max = Number(a.max_marks);
    grid.forEach((r, i) => {
      const row = i + 2, sid = (r[col('student_id')] ?? '').trim(), st = ((col('status') >= 0 ? r[col('status')] : '') ?? '').trim().toLowerCase() || 'scored', raw = (r[col('score')] ?? '').trim();
      if (!roster.has(sid)) return void issues.push({ row, message: `No learner with student ID "${sid}" in this class` });
      if (seen.has(sid)) return void issues.push({ row, message: `Student ID ${sid} appears twice` }); seen.add(sid);
      if (!STATUSES.includes(st)) return void issues.push({ row, message: `Unknown status "${st}"` });
      const score = Number(raw);
      if (st === 'scored' && (raw === '' || !Number.isFinite(score) || score < 0 || score > max)) return void issues.push({ row, message: `Score must be a number from 0 to ${max}` });
      entries.push({ learnerId: roster.get(sid), status: st, score: st === 'scored' ? score : undefined, reason: 'CSV import' });
    });
    if (grid.length > 500) issues.push({ row: 0, message: 'At most 500 rows per file' });
    if (dry || issues.length) return { rows: grid.length, issues, applied: false };
    return { rows: grid.length, issues, applied: true, saved: await saveEntries(x, a, entries) };
  });

  const move = (path: string, from: string[], to: string, roles: readonly string[], audit: string) =>
    k.secure('post', `/assessments/:id/${path}`, [...roles] as never, `${path[0]!.toUpperCase()}${path.slice(1)} an assessment`, async (x) => {
      const a = await assessmentFor(x, x.param('id'));
      if (!from.includes(a.state)) throw new ApiError(409, 'bad_state', `Only a ${from.join(' or ')} sheet can be ${path}ed (this one is ${a.state})`);
      if (path === 'submit') {
        const n = (await x.q.query('select count(*)::int as n from enrollments e where e.class_id = $1', [a.class_id])).rows[0].n;
        const done = (await x.q.query('select count(distinct learner_id)::int as n from mark_entries where assessment_id = $1', [a.id])).rows[0].n;
        if (done < n) throw new ApiError(409, 'incomplete', `${n - done} learner${n - done === 1 ? ' has' : 's have'} no entry yet. Mark them scored, absent, exempt or missing.`);
      }
      await x.q.query(`update assessments set state = $2, ${path === 'submit' ? 'submitted_by' : path === 'approve' ? 'approved_by' : 'released_by'} = $3${path === 'release' ? ', released_at = now()' : ''} where id = $1`, [a.id, to, x.p.userId]);
      await x.audit(audit, 'assessment', a.id);
      if (path === 'release') {
        const ls = (await x.q.query('select learner_id from enrollments where class_id = $1', [a.class_id])).rows;
        for (const l of ls) await enqueueForGuardians(x.q, x.p.tenantId, l.learner_id, 'results_released', `res:${a.id}:${l.learner_id}`);
      }
      return { state: to };
    });
  move('submit', ['draft'], 'submitted', ['owner', 'registrar', 'teacher'], 'assessment.submit');
  move('approve', ['submitted'], 'approved', staffRoles, 'assessment.approve');
  move('release', ['approved'], 'released', staffRoles, 'assessment.release');

  /** Compute one learner's results from RELEASED assessments only. */
  const compute = async (q: Ctx['q'], tenantId: string, learnerId: string, yearId: string, termId: string | null, passPercent: number | null = null) => {
    const rows = (await q.query(
      `select a.id, a.name, a.max_marks::float8 as max, a.weight::float8 as weight, s.name as subject, g.bands, g.name as scheme, g.version as "schemeVersion",
              m.status, m.score::float8 as score
         from assessments a join subjects s on s.id = a.subject_id join grading_schemes g on g.id = a.scheme_id join classes c on c.id = a.class_id
         join lateral (select status, score from mark_entries where assessment_id = a.id and learner_id = $2 order by id desc limit 1) m on true
        where a.tenant_id = $1 and a.state = 'released' and c.year_id = $3 and ($4::uuid is null or a.term_id = $4) order by s.name, a.created_at`, [tenantId, learnerId, yearId, termId])).rows;
    const by = new Map<string, typeof rows>();
    for (const r of rows) by.set(r.subject, [...(by.get(r.subject) ?? []), r]);
    const subjects = [...by].map(([subject, list]) => {
      const percent = subjectPercent(list.map((r) => ({ entry: { status: r.status, score: r.score }, max: r.max, weight: r.weight })));
      const counted = list.filter((r) => r.status === 'scored');
      return { subject, percent, grade: percent === null ? null : gradeFor(percent, list[0].bands), result: percent === null || passPercent === null ? null : percent >= passPercent ? 'pass' : 'fail', scheme: `${list[0].scheme} v${list[0].schemeVersion}`,
        obtained: roundHalfUp(counted.reduce((n, r) => n + r.score, 0), 2), outOf: roundHalfUp(counted.reduce((n, r) => n + r.max, 0), 2),
        assessments: list.map((r) => ({ name: r.name, status: r.status, score: r.score, max: r.max, weight: r.weight })) };
    });
    // Overall: every subject with a result counts equally; a subject with nothing to count (all absent or exempt) is left out rather than treated as zero.
    const graded = subjects.filter((s) => s.percent !== null);
    const overallPercent = graded.length ? roundHalfUp(graded.reduce((n, s) => n + s.percent!, 0) / graded.length, 1) : null;
    const overall = overallPercent === null ? null : { percent: overallPercent, grade: gradeFor(overallPercent, rows.find((r) => r.subject === graded[0]!.subject)!.bands), subjects: graded.length, of: subjects.length,
      // With a pass mark set, the learner passes only when every subject that has a result reaches it.
      result: passPercent === null ? null : graded.every((s) => s.percent! >= passPercent) ? 'pass' : 'fail' };
    return { subjects, overall, passPercent };
  };

  /** Optional pass mark in percent. Left out means the card shows grades only, with no pass or fail. */
  const passOf = (v: unknown): number | null => {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 100) throw bad('passPercent must be between 0 and 100');
    return n;
  };
  const cardArgs = async (x: Ctx) => {
    const b = await x.body(), learnerId = uuid(b.learnerId, 'learnerId'), yearId = uuid(b.yearId, 'yearId'), termId = b.termId ? uuid(b.termId, 'termId') : null;
    const l = (await x.q.query('select id, name, external_id from learners where id = $1 and tenant_id = $2', [learnerId, x.p.tenantId])).rows[0];
    if (!l) throw new ApiError(404, 'not_found', 'Learner not found');
    await period(x, yearId, termId);
    return { b, l, learnerId, yearId, termId, passPercent: passOf(b.passPercent) };
  };
  /** The year and term must exist in this school, and the term must belong to the year, so a card never carries a mismatched period. */
  const period = async (x: Ctx, yearId: string, termId: string | null) => {
    const y = (await x.q.query('select name from academic_years where id = $1 and tenant_id = $2', [yearId, x.p.tenantId])).rows[0];
    if (!y) throw new ApiError(404, 'not_found', 'Academic year not found');
    if (!termId) return { year: y.name as string, term: null as string | null };
    const t = (await x.q.query('select name from terms where id = $1 and year_id = $2 and tenant_id = $3', [termId, yearId, x.p.tenantId])).rows[0];
    if (!t) throw new ApiError(400, 'bad_term', 'That term is not part of the chosen year');
    return { year: y.name as string, term: t.name as string };
  };
  /** Issues one card from released results. Returns null when nothing is released yet (the caller decides if that is an error). */
  const issueCard = async (x: Ctx, l: { id: string; name: string; external_id: string | null }, yearId: string, termId: string | null, reasonRaw: unknown, whenCurrent: 'reissue' | 'skip', passPercent: number | null) => {
    const res = await compute(x.q, x.p.tenantId, l.id, yearId, termId, passPercent);
    if (!res.subjects.length) return { outcome: 'nothing_released' as const };
    const prev = (await x.q.query(
      `select r.id, r.version from report_cards r where r.learner_id = $1 and r.year_id = $2 and r.term_id is not distinct from $3 and not exists (select 1 from report_card_withdrawals w where w.report_card_id = r.id) order by version desc limit 1`, [l.id, yearId, termId])).rows[0];
    if (prev && whenCurrent === 'skip') return { outcome: 'already_issued' as const };
    let reason: string | null = null;
    if (prev) reason = str(reasonRaw, 'reason', 3, 300); // reissuing needs a stated reason; nothing is edited silently
    const per = await period(x, yearId, termId);
    const cls = (await x.q.query('select c.name from enrollments e join classes c on c.id = e.class_id where e.learner_id = $1 and c.year_id = $2 order by c.name limit 1', [l.id, yearId])).rows[0];
    const data = { learner: { id: l.id, name: l.name, studentId: l.external_id }, className: cls?.name ?? null, yearName: per.year, termName: per.term, ...res, issuedAt: new Date().toISOString() };
    const version = (await x.q.query('select coalesce(max(version), 0) + 1 as v from report_cards where learner_id = $1 and year_id = $2 and term_id is not distinct from $3', [l.id, yearId, termId])).rows[0].v;
    const r = (await x.q.query('insert into report_cards (tenant_id, learner_id, year_id, term_id, version, data, issued_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [x.p.tenantId, l.id, yearId, termId, version, JSON.stringify(data), x.p.userId])).rows[0];
    if (prev) await x.q.query('insert into report_card_withdrawals (report_card_id, tenant_id, reason, actor_id) values ($1,$2,$3,$4)', [prev.id, x.p.tenantId, reason, x.p.userId]);
    await x.audit('report_card.issue', 'report_card', r.id, { version, replaced: prev?.id ?? null, reason });
    return { outcome: 'issued' as const, id: r.id as string, version: version as number };
  };
  k.secure('post', '/report-cards/preview', [...staffRoles], 'Preview computed results from released assessments (issues nothing)', async (x) => {
    const { l, learnerId, yearId, termId, passPercent } = await cardArgs(x);
    return { learner: { id: l.id, name: l.name }, ...(await compute(x.q, x.p.tenantId, learnerId, yearId, termId, passPercent)) };
  });
  k.secure('post', '/report-cards/issue', [...staffRoles], 'Issue a report card (a new version withdraws the previous one, with a reason)', async (x) => {
    const { b, l, yearId, termId, passPercent } = await cardArgs(x);
    const r = await issueCard(x, l, yearId, termId, b.reason, 'reissue', passPercent);
    if (r.outcome !== 'issued') throw new ApiError(409, 'nothing_released', 'No released results yet for this learner, so there is nothing to issue.');
    return x.c.json({ id: r.id, version: r.version }, 201);
  });
  // Whole class at once: issues a first card for everyone who has released results and has no current card. Cards that already exist are left alone;
  // correcting one learner is a deliberate reissue with a reason, never a side effect of a bulk run.
  k.secure('post', '/report-cards/issue-class', [...staffRoles], 'Issue report cards for every learner in a class who has released results and no current card', async (x) => {
    const b = await x.body(), classId = uuid(b.classId, 'classId'), yearId = uuid(b.yearId, 'yearId'), termId = b.termId ? uuid(b.termId, 'termId') : null;
    if (!(await x.q.query('select 1 from classes where id = $1 and tenant_id = $2', [classId, x.p.tenantId])).rowCount) throw new ApiError(404, 'not_found', 'Class not found');
    await period(x, yearId, termId);
    const passPercent = passOf(b.passPercent);
    const ls = (await x.q.query('select l.id, l.name, l.external_id from enrollments e join learners l on l.id = e.learner_id where e.class_id = $1 and (not l.archived or l.left_on is not null) order by l.name', [classId])).rows;
    const out = { issued: 0, alreadyIssued: 0, noResults: [] as string[] };
    for (const l of ls) {
      const r = await issueCard(x, l, yearId, termId, null, 'skip', passPercent);
      if (r.outcome === 'issued') out.issued++; else if (r.outcome === 'already_issued') out.alreadyIssued++; else out.noResults.push(l.name);
    }
    return { ...out, learners: ls.length };
  });
  k.secure('post', '/report-cards/:id/withdraw', [...staffRoles], 'Withdraw an issued report card without replacing it', async (x) => {
    const reason = str((await x.body()).reason, 'reason', 3, 300);
    const r = await x.q.query('insert into report_card_withdrawals (report_card_id, tenant_id, reason, actor_id) select id, tenant_id, $3, $4 from report_cards where id::text = $1 and tenant_id = $2 on conflict do nothing returning report_card_id', [x.param('id'), x.p.tenantId, reason, x.p.userId]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'No such issued report card (or already withdrawn)');
    await x.audit('report_card.withdraw', 'report_card', x.param('id'), { reason });
    return { ok: true };
  });
  // Printable mark sheet of an issued report card. It is drawn from the frozen snapshot, so it can never differ from what was issued.
  k.secure('get', '/report-cards/:id/pdf', ['owner', 'registrar', 'guardian'], 'Mark sheet PDF of an issued report card (families: only current cards of linked children)', async (x) => {
    const r = (await x.q.query(
      `select r.id, r.version, r.data, r.created_at, l.name as learner, t.name as institution, (w.report_card_id is not null) as withdrawn
         from report_cards r join learners l on l.id = r.learner_id join tenants t on t.id = r.tenant_id left join report_card_withdrawals w on w.report_card_id = r.id
        where r.id::text = $1 and r.tenant_id = $2 and ($3 or (w.report_card_id is null and exists (select 1 from guardianships g where g.user_id = $4 and g.learner_id = r.learner_id)))`,
      [x.param('id'), x.p.tenantId, x.staff, x.p.userId])).rows[0];
    if (!r) throw new ApiError(404, 'not_found', 'Report card not found');
    type Sub = { subject: string; percent: number | null; grade: string | null; result?: string | null; obtained?: number; outOf?: number; assessments: { name: string; status: string; score: number | null; max: number; weight?: number }[] };
    const d = r.data as { learner: { name: string; studentId?: string | null }; className?: string | null; yearName?: string; termName?: string | null; subjects: Sub[]; overall?: { percent: number; grade: string; subjects: number; of: number; result?: string | null } | null; passPercent?: number | null };
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `Report card ${r.learner}`, Author: r.institution } }), chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c)); const done = new Promise<Buffer>((res) => doc.on('end', () => res(Buffer.concat(chunks))));
    const L = 48, W = 499, col = { name: L, marks: L + 250, pct: L + 345, grade: L + 425 };
    doc.font('Helvetica-Bold').fontSize(17).text(r.institution, L, 48).font('Helvetica').fontSize(11).fillColor('#444')
      .text(`Report card${d.termName ? `, ${d.termName}` : ''}${d.yearName ? `, ${d.yearName}` : ''}`).fillColor('#000').moveDown(0.6);
    doc.font('Helvetica-Bold').fontSize(12).text(r.learner).font('Helvetica').fontSize(9.5).fillColor('#444')
      .text([d.className, d.learner.studentId ? `ID ${d.learner.studentId}` : null].filter(Boolean).join('  ·  ') || ' ').fillColor('#000');
    if (r.withdrawn) doc.moveDown(0.3).fillColor('#b00020').font('Helvetica-Bold').text('WITHDRAWN: this report card is not valid.').font('Helvetica').fillColor('#000');
    doc.moveDown(0.8);
    const head = (y: number) => { doc.rect(L, y - 4, W, 20).fill('#eef2ee').fillColor('#000').font('Helvetica-Bold').fontSize(9.5);
      doc.text('Subject', col.name + 6, y, { width: 230 }).text('Marks', col.marks, y, { width: 80 }).text('Percent', col.pct, y, { width: 70 }).text('Grade', col.grade, y, { width: 60 }); doc.font('Helvetica'); };
    head(doc.y);
    doc.y += 24;
    for (const sub of d.subjects) {
      const need = 24 + sub.assessments.length * 13;
      if (doc.y + need > 770) { doc.addPage(); head(doc.y); doc.y += 24; }
      const y = doc.y;
      doc.font('Helvetica-Bold').fontSize(10.5).text(sub.subject, col.name + 6, y, { width: 235 }).font('Helvetica')
        .text(sub.outOf ? `${sub.obtained} / ${sub.outOf}` : '-', col.marks, y, { width: 90 })
        .text(sub.percent === null ? 'no result' : `${Number(sub.percent).toFixed(1)}%`, col.pct, y, { width: 75 })
        .font('Helvetica-Bold').text(`${sub.grade ?? '-'}${sub.result === 'fail' ? '  (below pass mark)' : ''}`, col.grade, y, { width: 80 }).font('Helvetica');
      doc.y = y + 16;
      for (const a of sub.assessments) {
        doc.fontSize(8.5).fillColor('#555').text(`${a.name}${a.weight ? ` (weight ${a.weight})` : ''}`, col.name + 18, doc.y, { width: 222, continued: false });
        doc.y -= 11; doc.text(a.status === 'scored' ? `${a.score} / ${a.max}` : a.status, col.marks, doc.y, { width: 90 });
        doc.fillColor('#000'); doc.y += 2;
      }
      doc.moveTo(L, doc.y + 2).lineTo(L + W, doc.y + 2).strokeColor('#d6dcd6').lineWidth(0.5).stroke(); doc.y += 8;
    }
    if (d.overall) {
      doc.moveDown(0.4).font('Helvetica-Bold').fontSize(11).text(`Overall: ${Number(d.overall.percent).toFixed(1)}%, grade ${d.overall.grade}${d.overall.result ? `, ${d.overall.result === 'pass' ? 'PASS' : 'DID NOT PASS'} (pass mark ${d.passPercent}%)` : ''}`, L + 6)
        .font('Helvetica').fontSize(8.5).fillColor('#555').text(`Average of ${d.overall.subjects} subject${d.overall.subjects === 1 ? '' : 's'} with a result${d.overall.of > d.overall.subjects ? ` (${d.overall.of - d.overall.subjects} with nothing to count were left out)` : ''}.`, L + 6).fillColor('#000');
    }
    doc.moveDown(1).fontSize(8).fillColor('#777').text(`Version ${r.version}, issued ${new Date(r.created_at).toISOString().slice(0, 10)}. Drawn from the issued record, so it cannot differ from what the school released.`, L).fillColor('#000');
    doc.end();
    return new Response(new Uint8Array(await done), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="mark-sheet-v${r.version}.pdf"` } });
  });
  // Families see only issued, non-withdrawn cards for children they are linked to; staff see everything including withdrawn history.
  k.secure('get', '/report-cards', ['owner', 'registrar', 'guardian'], 'Report cards (families: current issued cards of linked children)', async ({ q, p, staff, qs }) => ({
    reportCards: (await q.query(
      `select r.id, r.version, r.learner_id as "learnerId", l.name as learner, r.year_id as "yearId", r.term_id as "termId", r.created_at as "issuedAt", (w.report_card_id is not null) as withdrawn, w.reason as "withdrawnReason",
              r.data
         from report_cards r join learners l on l.id = r.learner_id left join report_card_withdrawals w on w.report_card_id = r.id
        where r.tenant_id = $1 and ($2 or (w.report_card_id is null and exists (select 1 from guardianships g where g.user_id = $3 and g.learner_id = r.learner_id)))
          and ($4::text is null or r.learner_id::text = $4) order by r.created_at desc limit 200`, [p.tenantId, staff, p.userId, qs('learnerId') ?? null])).rows,
  }));
}
