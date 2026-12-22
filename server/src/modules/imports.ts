import { randomBytes, randomUUID } from 'node:crypto';
import { hashPassword } from '../auth.ts';
import { parseCsv } from '../csv.ts';
import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import type { Mailer } from '../mail.ts';
import { bad, todayIn, uuid } from '../validate.ts';
import { ageOn, MIN_AGE_WITHOUT_CONSENT } from './learnerportal.ts';
import { nextNumber } from '../numbering.ts';
import { sha } from '../totp.ts';
import { fieldsOf, mapGrid } from '../importmap.ts';

export const KINDS = ['learners', 'guardians', 'staff', 'classes', 'fees', 'links', 'enrolments', 'learner_accounts'] as const;
export type Kind = (typeof KINDS)[number];
type Issue = { row: number; field: string; message: string };
/** The minimum an import needs from a request: a tenant-scoped transaction, who is acting, and an audit hook. */
export type Actor = Pick<Ctx, 'q' | 'audit'> & { p: Pick<Ctx['p'], 'tenantId' | 'userId' | 'roles'> };

/** First row of each file. Only the columns marked required must be present; the rest are optional extras. */
export const TEMPLATES: Record<Kind, string> = {
  learners: 'name,external_id,class,guardian_name,guardian_email',
  guardians: 'name,email,student_id',
  staff: 'name,email,role,employee_no,designation,classes',
  classes: 'name',
  fees: 'external_id,kind,description,amount_minor,due_date',
  links: 'student_id,guardian_email,guardian_name',
  enrolments: 'student_id,class',
  learner_accounts: 'student_id,email,date_of_birth',
};
export const KIND_HELP: Record<Kind, string> = {
  learners: 'Add students. Optionally put each in a class and link their parents in the same row; missing classes and parent accounts are created for you. Use ; between several classes or parents.',
  guardians: 'Add parent or guardian accounts. Optionally list the student IDs they belong to (use ; between several).',
  staff: 'Add teachers, registrars or finance staff. Teachers can be given their classes in the same row (use ; between several).',
  classes: 'Add classes or sections.',
  fees: 'Add one fee invoice per row for students that already exist.',
  links: 'Connect existing students to their parents. Missing parent accounts are created. One row per student and parent.',
  enrolments: 'Put existing students into classes. One row per student and class.',
  learner_accounts: `Give existing students their own sign-in. A student aged ${MIN_AGE_WITHOUT_CONSENT} or over (by the date of birth on record, or the one in this file when none is recorded) gets it at once; for everyone else a linked parent is asked to consent from their own screen first. Rows that wait are listed.`,
};
const REQUIRED: Record<Kind, string[]> = { learners: ['name'], guardians: ['name', 'email'], staff: ['name', 'email'], classes: ['name'], fees: ['external_id', 'amount_minor', 'due_date'], links: ['student_id', 'guardian_email'], enrolments: ['student_id', 'class'], learner_accounts: ['student_id', 'email'] };
const STAFF_ROLES = ['teacher', 'registrar', 'finance'];
const FEE_KINDS = ['admission', 'tuition', 'exam', 'transport', 'other'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const list = (v: string) => v.split(/[;|]/).map((s) => s.trim()).filter(Boolean);
const nameFromEmail = (e: string) => { const n = e.split('@')[0]!.replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim(); return n.length >= 2 ? n : 'Parent'; };

type Person = { email: string; name: string };
/** Check every row of a file against what is already in the school. Returns clean rows, every issue found, and a plain summary of what applying would do. */
async function validate(a: Actor, kind: Kind, input: string[][], chosen: Record<string, string> = {}) {
  const currency = (await a.q.query('select currency from tenants where id = $1', [a.p.tenantId])).rows[0].currency as string;
  const { grid, offset, used, headers } = mapGrid(kind, input, chosen, new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits);
  const head = grid.shift() ?? [];
  const missing = REQUIRED[kind].filter((c) => !head.includes(c));
  if (missing.length) throw new ApiError(400, 'invalid_request', `The file needs a header row with: ${TEMPLATES[kind]} (missing ${missing.join(', ')})`, { columns: { headers, missing, fields: fieldsOf(kind), used } });
  if (grid.length > 2000) throw bad('Import at most 2000 rows at a time');
  const get = (r: string[], n: string) => (head.indexOf(n) >= 0 ? r[head.indexOf(n)] ?? '' : '').trim();
  const t = a.p.tenantId, issues: Issue[] = [], rows: Record<string, unknown>[] = [], seen = new Set<string>();
  const flag = (row: number, field: string, message: string) => issues.push({ row, field, message });
  const dupInFile = (row: number, field: string, v: string) => { const key = `${field}:${v.toLowerCase()}`; if (seen.has(key)) flag(row, field, `${v} appears twice in this file`); seen.add(key); };
  const one = async (sql: string, p: unknown[]) => new Set((await a.q.query(sql, p)).rows.map((r) => String(r.v).toLowerCase()));
  const col = (n: string) => grid.flatMap((r) => list(get(r, n))).filter(Boolean);
  let existing = new Set<string>(), learners = new Map<string, string>();
  const accounts = new Map<string, { roles: string[] }>(); // every account named in this file, by email
  const wantEmails = [...col('guardian_email'), ...col('email')].map((e) => e.toLowerCase());
  if (wantEmails.length) for (const r of (await a.q.query('select lower(email) e, roles from users where tenant_id = $1 and lower(email) = any($2)', [t, wantEmails])).rows) accounts.set(r.e, { roles: r.roles });
  const knownClasses = new Set((await a.q.query('select lower(name) n from classes where tenant_id = $1 and (year_id is null or year_id not in (select id from academic_years where status = \'archived\'))', [t])).rows.map((r) => r.n as string));
  const newClasses = new Set<string>(), newGuardians = new Set<string>(), linkCount = { n: 0 }, enrolCount = { n: 0 };
  const classNames = (row: number, v: string) => { const out = list(v); for (const c of out) { if (c.length > 120) flag(row, 'class', 'Class names can be at most 120 characters'); if (!knownClasses.has(c.toLowerCase())) newClasses.add(c); } return out; };
  const guardianFor = (row: number, em: string, nm: string, field: string): Person | null => {
    const e = em.toLowerCase();
    if (!EMAIL.test(e)) { flag(row, field, `${em} is not a valid email address`); return null; }
    const acc = accounts.get(e);
    if (acc && !acc.roles.includes('guardian')) { flag(row, field, `${e} is already a staff account, not a parent account`); return null; }
    if (!acc) newGuardians.add(e);
    return { email: e, name: (nm || nameFromEmail(e)).slice(0, 120) };
  };
  if (kind === 'learners' || kind === 'links' || kind === 'enrolments' || kind === 'guardians' || kind === 'fees' || kind === 'learner_accounts') {
    const ids = [...col(kind === 'learners' ? 'external_id' : kind === 'fees' ? 'external_id' : 'student_id')];
    if (kind === 'learners') existing = await one('select external_id as v from learners where tenant_id = $1 and external_id = any($2)', [t, ids]);
    else learners = new Map((await a.q.query('select external_id e, id from learners where tenant_id = $1 and not archived and external_id = any($2)', [t, ids])).rows.map((r) => [r.e, r.id]));
  } else if (kind === 'classes') existing = knownClasses;
  // learner sign-ins: what is recorded about each student now (date of birth, an existing account, an open consent request)
  const waiting: { row: number; studentId: string; email: string; reason: string }[] = [], consent = { ready: 0, waiting: 0 };
  const known = new Map<string, { name: string; dob: string | null; has: boolean; pending: boolean }>();
  let today = '';
  if (kind === 'learner_accounts') {
    today = todayIn((await a.q.query('select timezone from tenants where id = $1', [t])).rows[0].timezone);
    for (const r of (await a.q.query(`select l.id, l.name, p.dob::text as dob, exists (select 1 from learner_accounts x where x.learner_id = l.id) as has,
        exists (select 1 from learner_account_requests q where q.learner_id = l.id and q.status = 'pending') as pending
      from learners l left join learner_profiles p on p.learner_id = l.id where l.id = any($1)`, [[...learners.values()]])).rows) known.set(r.id, { name: r.name, dob: r.dob, has: r.has, pending: r.pending });
  }
  const empNos = kind === 'staff' ? await one('select employee_no as v from staff_profiles where tenant_id = $1 and employee_no = any($2)', [t, col('employee_no')]) : new Set<string>();

  grid.forEach((r, i) => {
    const row = i + 2, name = get(r, 'name');
    if (kind !== 'fees' && kind !== 'links' && kind !== 'enrolments' && kind !== 'learner_accounts' && (name.length < 2 || name.length > 120)) flag(row, 'name', 'Name must be 2-120 characters');
    if (kind === 'learners') {
      const ext = get(r, 'external_id'), emails = list(get(r, 'guardian_email')), gnames = list(get(r, 'guardian_name'));
      if (ext) { if (existing.has(ext.toLowerCase())) flag(row, 'external_id', `Student ID ${ext} already exists`); dupInFile(row, 'external_id', ext); }
      const guardians = emails.map((e, n) => guardianFor(row, e, gnames[n] ?? '', 'guardian_email')).filter((g): g is Person => !!g);
      linkCount.n += guardians.length;
      const cls = classNames(row, get(r, 'class')); enrolCount.n += cls.length;
      rows.push({ name, ext, classes: cls, guardians });
    } else if (kind === 'guardians' || kind === 'staff') {
      const em = get(r, 'email').toLowerCase(), role = kind === 'staff' ? (get(r, 'role') || 'teacher').toLowerCase() : 'guardian';
      if (!EMAIL.test(em)) flag(row, 'email', 'Not a valid email address');
      else { if (accounts.has(em)) flag(row, 'email', `${em} already has an account`); dupInFile(row, 'email', em); }
      let students: string[] = [], cls: string[] = [];
      if (kind === 'staff') {
        if (!STAFF_ROLES.includes(role)) flag(row, 'role', `Role must be one of ${STAFF_ROLES.join(', ')}`);
        const emp = get(r, 'employee_no');
        if (emp) { if (empNos.has(emp.toLowerCase())) flag(row, 'employee_no', `Employee number ${emp} is already used`); dupInFile(row, 'employee_no', emp); }
        cls = classNames(row, get(r, 'classes'));
        if (cls.length && role !== 'teacher') flag(row, 'classes', 'Only teachers can be given classes');
        enrolCount.n += cls.length;
      } else {
        students = list(get(r, 'student_id'));
        for (const s of students) if (!learners.has(s)) flag(row, 'student_id', `No student with ID ${s}`);
        linkCount.n += students.length;
      }
      rows.push({ name, email: em, role, employeeNo: get(r, 'employee_no') || null, designation: get(r, 'designation') || null, classes: cls, students });
    } else if (kind === 'classes') {
      if (existing.has(name.toLowerCase())) flag(row, 'name', `A class called ${name} already exists`);
      dupInFile(row, 'name', name);
      rows.push({ name });
    } else if (kind === 'links') {
      const ext = get(r, 'student_id'), g = guardianFor(row, get(r, 'guardian_email'), get(r, 'guardian_name'), 'guardian_email');
      if (!learners.has(ext)) flag(row, 'student_id', `No student with ID ${ext || '(blank)'}`);
      dupInFile(row, 'link', `${ext}|${get(r, 'guardian_email')}`);
      linkCount.n++;
      rows.push({ ext, guardian: g });
    } else if (kind === 'learner_accounts') {
      const ext = get(r, 'student_id'), em = get(r, 'email').toLowerCase(), csvDob = get(r, 'date_of_birth');
      const lid = learners.get(ext), k = lid ? known.get(lid) : undefined;
      if (!k) flag(row, 'student_id', `No student with ID ${ext || '(blank)'}`);
      else if (k.has) flag(row, 'student_id', `${ext} already has a sign-in`);
      else if (k.pending) flag(row, 'student_id', `A parent has already been asked to consent for ${ext}`);
      dupInFile(row, 'student_id', ext);
      if (!EMAIL.test(em)) flag(row, 'email', 'Not a valid email address');
      else { if (accounts.has(em)) flag(row, 'email', `${em} already has an account`); dupInFile(row, 'email', em); }
      let dob: string | null = null;
      if (csvDob) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(csvDob) || isNaN(Date.parse(csvDob))) flag(row, 'date_of_birth', 'Date must be YYYY-MM-DD');
        else if (csvDob > today) flag(row, 'date_of_birth', 'The date of birth cannot be in the future');
        else if (k?.dob && k.dob !== csvDob) flag(row, 'date_of_birth', `The record says ${k.dob}, not ${csvDob}. Correct the student record first if this file is right`);
        else dob = csvDob;
      }
      const effective = k?.dob ?? dob;
      const needsConsent = !effective || ageOn(effective, today) < MIN_AGE_WITHOUT_CONSENT;
      if (k && !k.has && !k.pending) {
        if (needsConsent) { consent.waiting++; waiting.push({ row, studentId: ext, email: em, reason: effective ? `Under ${MIN_AGE_WITHOUT_CONSENT}: a parent will be asked to consent` : 'No date of birth on record: a parent will be asked to consent' }); }
        else consent.ready++;
      }
      rows.push({ learnerId: lid ?? null, name: k?.name ?? '', email: em, dob: k?.dob ? null : dob, needsConsent });
    } else if (kind === 'enrolments') {
      const ext = get(r, 'student_id'), cls = classNames(row, get(r, 'class'));
      if (!learners.has(ext)) flag(row, 'student_id', `No student with ID ${ext || '(blank)'}`);
      if (!cls.length) flag(row, 'class', 'Give a class');
      enrolCount.n += cls.length;
      rows.push({ ext, classes: cls });
    } else {
      const ext = get(r, 'external_id'), amt = Number(get(r, 'amount_minor')), due = get(r, 'due_date'), fk = (get(r, 'kind') || 'tuition').toLowerCase();
      if (!learners.has(ext)) flag(row, 'external_id', `No learner with student ID ${ext || '(blank)'}`);
      if (!FEE_KINDS.includes(fk)) flag(row, 'kind', `Kind must be one of ${FEE_KINDS.join(', ')}`);
      if (!Number.isInteger(amt) || amt <= 0) flag(row, 'amount_minor', 'Amount must be a positive whole number of minor units');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || isNaN(Date.parse(due))) flag(row, 'due_date', 'Date must be YYYY-MM-DD');
      const desc = get(r, 'description') || 'Imported fee';
      rows.push({ learnerId: learners.get(ext) ?? null, kind: fk, description: desc.slice(0, 200), amount: amt, due });
    }
  });
  const summary = { newClasses: newClasses.size, newGuardians: newGuardians.size, links: linkCount.n, enrolments: enrolCount.n, ...(kind === 'learner_accounts' ? { newLearnerAccounts: consent.ready, consentRequests: consent.waiting } : {}) };
  // Row numbers must match the person's own file, including any title rows above the header.
  for (const x of [...issues, ...waiting]) x.row += offset;
  return { rows, issues, summary, waiting, mapping: used };
}

const mustBeOwner = (a: Actor, kind: Kind) => {
  if ((kind === 'fees' || kind === 'staff') && !a.p.roles.includes('owner')) throw new ApiError(403, 'forbidden', `Only an owner can import ${kind}`);
};

/** Check a CSV and store it as a batch. Nothing is created yet. */
export async function previewImport(a: Actor, kind: Kind, csv: string, chosen: Record<string, string> = {}) {
  mustBeOwner(a, kind);
  const { rows, issues, summary, waiting, mapping } = await validate(a, kind, parseCsv(csv), chosen);
  const r = await a.q.query('insert into import_batches (tenant_id, kind, row_count, issues, payload, created_by) values ($1,$2,$3,$4,$5,$6) returning id', [a.p.tenantId, kind, rows.length, JSON.stringify(issues), JSON.stringify({ rows, summary, waiting }), a.p.userId]);
  await a.audit('import.preview', 'import_batch', r.rows[0].id, { kind, rows: rows.length, issues: issues.length });
  return { batchId: r.rows[0].id as string, kind, rows: rows.length, issues, summary, waiting, mapping, canApply: !issues.length && rows.length > 0 };
}

export type NewAccount = { id: string; email: string; name: string };
/** Create everything in a clean batch, all or nothing (the caller's transaction is the "all"). */
export async function applyBatch(a: Actor, batchId: string): Promise<{ created: number; newAccounts: NewAccount[] }> {
  const b = (await a.q.query(`select id, kind, payload, issues from import_batches where id::text = $1 and tenant_id = $2 and status = 'previewed' for update`, [batchId, a.p.tenantId])).rows[0];
  if (!b) throw new ApiError(404, 'not_found', 'No previewed batch with that id');
  mustBeOwner(a, b.kind);
  const payload: Record<string, any>[] = Array.isArray(b.payload) ? b.payload : b.payload.rows;
  if (b.issues.length || !payload.length) throw new ApiError(409, 'has_issues', 'Fix the file and preview it again; this batch has problems');
  const t = a.p.tenantId, q = a.q, items: [string, string, string | null][] = [], newAccounts: NewAccount[] = [];
  const classIds = new Map<string, string>();
  const classId = async (name: string) => {
    const key = name.toLowerCase(); let id = classIds.get(key);
    if (!id) {
      id = (await q.query('select id from classes where tenant_id = $1 and lower(name) = $2 and (year_id is null or year_id not in (select id from academic_years where status = \'archived\')) order by created_at desc', [t, key])).rows[0]?.id as string | undefined;
      if (!id) { id = (await q.query('insert into classes (tenant_id, name) values ($1,$2) returning id', [t, name])).rows[0].id as string; items.push(['classes', id, null]); }
      classIds.set(key, id);
    }
    return id;
  };
  const createUser = async (email: string, name: string, role: string) => {
    // Nobody knows these passwords: people choose their own through the invite or "forgot password" link.
    const hash = await hashPassword(randomBytes(18).toString('base64url'));
    const id = (await q.query('insert into users (tenant_id, email, name, pw_hash, roles, setup_pending) values ($1,$2,$3,$4,$5,true) returning id', [t, email, name, hash, [role]])).rows[0].id as string;
    items.push(['users', id, null]); newAccounts.push({ id, email, name });
    return id;
  };
  const guardianId = async (g: Person) => {
    const row = (await q.query(`select id, roles from users where tenant_id = $1 and lower(email) = $2`, [t, g.email])).rows[0];
    if (row) { if (!row.roles.includes('guardian')) throw bad(`${g.email} is not a parent account`); return row.id as string; }
    return createUser(g.email, g.name, 'guardian');
  };
  const link = async (learnerId: string, userId: string) => {
    if ((await q.query('insert into guardianships (tenant_id, user_id, learner_id) values ($1,$2,$3) on conflict do nothing returning user_id', [t, userId, learnerId])).rowCount) items.push(['guardianships', learnerId, userId]);
  };
  const enrol = async (learnerId: string, cls: string) => {
    const cid = await classId(cls);
    if ((await q.query('insert into enrollments (tenant_id, class_id, learner_id) values ($1,$2,$3) on conflict do nothing returning learner_id', [t, cid, learnerId])).rowCount) items.push(['enrollments', learnerId, cid]);
  };
  const learnerByExt = async (ext: string) => {
    const id = (await q.query('select id from learners where tenant_id = $1 and external_id = $2 and not archived', [t, ext])).rows[0]?.id as string | undefined;
    if (!id) throw bad(`No student with ID ${ext}`);
    return id;
  };

  if (b.kind === 'fees') {
    const cur = (await q.query('select currency from tenants where id = $1', [t])).rows[0].currency;
    for (const r of payload) { const id = (await q.query(`insert into invoices (tenant_id, learner_id, number, kind, description, currency, amount_minor, due_date, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [t, r.learnerId, await nextNumber(q, t, 'invoice', 'INV'), r.kind, r.description, cur, r.amount, r.due, a.p.userId])).rows[0].id; items.push(['invoices', id, null]); }
  } else if (b.kind === 'classes') {
    for (const r of payload) items.push(['classes', (await q.query('insert into classes (tenant_id, name) values ($1,$2) returning id', [t, r.name])).rows[0].id, null]);
  } else if (b.kind === 'learners') {
    for (const r of payload) {
      const id = (await q.query('insert into learners (id, tenant_id, name, external_id) values ($1,$2,$3,nullif($4,\'\')) returning id', [randomUUID(), t, r.name, r.ext])).rows[0].id;
      items.push(['learners', id, null]);
      for (const g of r.guardians ?? []) await link(id, await guardianId(g));
      for (const c of r.classes ?? []) await enrol(id, c);
    }
  } else if (b.kind === 'learner_accounts') {
    // The consent rule is decided again here, from what is recorded now, so a file checked earlier cannot slip past it.
    const today = todayIn((await q.query('select timezone from tenants where id = $1', [t])).rows[0].timezone);
    for (const r of payload) {
      const rec = (await q.query('select p.dob::text as dob from learners l left join learner_profiles p on p.learner_id = l.id where l.id = $1 and l.tenant_id = $2 and not l.archived', [r.learnerId, t])).rows[0];
      if (!rec) throw bad('A student in this file no longer exists. Check the file again');
      if (!rec.dob && r.dob) {                                   // the file supplies a missing date of birth, the same thing staff can enter on the student record
        await q.query(`insert into learner_profiles (learner_id, tenant_id, dob, updated_by) values ($1,$2,$3,$4) on conflict (learner_id) do update set dob = $3, updated_by = $4, updated_at = now()`, [r.learnerId, t, r.dob, a.p.userId]);
        await a.audit('learner.dob.set', 'learner', r.learnerId, { via: 'import' });
        rec.dob = r.dob;
      }
      if (!rec.dob || ageOn(rec.dob, today) < MIN_AGE_WITHOUT_CONSENT) {
        const id = (await q.query(`insert into learner_account_requests (tenant_id, learner_id, email, requested_by) values ($1,$2,$3,$4) returning id`, [t, r.learnerId, r.email, a.p.userId])).rows[0].id as string;
        items.push(['learner_account_requests', id, null]);
      } else {
        const uid = await createUser(r.email, r.name, 'learner');
        await q.query('insert into learner_accounts (user_id, learner_id, tenant_id, consent_by, consent_at, created_by) values ($1,$2,$3,null,null,$4)', [uid, r.learnerId, t, a.p.userId]);
        items.push(['learner_accounts', uid, null]);
      }
    }
  } else if (b.kind === 'links') {
    for (const r of payload) await link(await learnerByExt(r.ext), await guardianId(r.guardian));
  } else if (b.kind === 'enrolments') {
    for (const r of payload) { const id = await learnerByExt(r.ext); for (const c of r.classes) await enrol(id, c); }
  } else {
    for (const r of payload) {
      const id = await createUser(r.email, r.name, r.role);
      if (b.kind === 'staff') {
        await q.query('insert into staff_profiles (user_id, tenant_id, employee_no, designation) values ($1,$2,$3,$4)', [id, t, r.employeeNo, r.designation]);
        for (const c of r.classes ?? []) { const cid = await classId(c); await q.query('insert into class_teachers (tenant_id, class_id, user_id) values ($1,$2,$3) on conflict do nothing', [t, cid, id]); items.push(['class_teachers', cid, id]); }
      } else for (const s of r.students ?? []) await link(await learnerByExt(s), id);
    }
  }
  for (let i = 0; i < items.length; i++) await q.query('insert into import_items (batch_id, tenant_id, seq, entity, entity_id, link_user) values ($1,$2,$3,$4,$5,$6)', [b.id, t, i, items[i]![0], items[i]![1], items[i]![2]]);
  await q.query(`update import_batches set status = 'applied', applied_at = now(), payload = '[]' where id = $1`, [b.id]);
  await a.audit('import.apply', 'import_batch', b.id, { kind: b.kind, created: items.length });
  return { created: items.length, newAccounts };
}

/** Email each new account a link to choose its own password (valid 7 days). Returns how many mails went out. */
export async function sendInvites(db: { query: (s: string, v?: unknown[]) => Promise<unknown> }, mailer: Mailer, siteUrl: string, institution: string, accounts: NewAccount[]): Promise<number> {
  if (!mailer.configured) return 0;
  let sent = 0;
  for (const u of accounts) {
    const token = randomBytes(32).toString('base64url');
    await db.query(`insert into password_resets (token_hash, user_id, expires_at) values ($1,$2, now() + interval '7 days')`, [sha(token), u.id]);
    try {
      await mailer.send(u.email, `Your ${institution} account on SchoolKick`, `Hello ${u.name},\n\n${institution} has set up an account for you. Choose your password here (the link works for 7 days):\n${siteUrl.replace(/\/$/, '')}/app/?reset=${token}\n\nAfter that, sign in at ${siteUrl.replace(/\/$/, '')}/app/ with this email address.`);
      await db.query(`update users set invited_at = now(), invite_expires_at = now() + interval '7 days', invite_error = null where id = $1`, [u.id]);
      sent++;
    } catch (e: any) {
      const why = String(e?.message ?? e).slice(0, 200);
      console.error(JSON.stringify({ level: 'error', msg: 'invite mail failed', err: why.slice(0, 120) }));
      await db.query(`update users set invited_at = now(), invite_expires_at = null, invite_error = $2 where id = $1`, [u.id, why]).catch(() => {});
    }
  }
  return sent;
}

/** Remove what a batch created, while nothing else refers to it. Throws ApiError 409 when it has been used. */
export async function rollbackBatch(a: Actor, batchId: string) {
  const b = (await a.q.query(`select id, kind from import_batches where id::text = $1 and tenant_id = $2 and status = 'applied' for update`, [batchId, a.p.tenantId])).rows[0];
  if (!b) throw new ApiError(404, 'not_found', 'No applied batch with that id');
  mustBeOwner(a, b.kind);
  const items = (await a.q.query('select entity, entity_id, link_user from import_items where batch_id = $1 order by seq desc', [b.id])).rows;
  await a.q.query('savepoint rb');
  try {
    for (const i of items) {
      if (i.entity === 'guardianships') await a.q.query('delete from guardianships where learner_id = $1 and user_id = $2', [i.entity_id, i.link_user]);
      else if (i.entity === 'enrollments') await a.q.query('delete from enrollments where learner_id = $1 and class_id = $2', [i.entity_id, i.link_user]);
      else if (i.entity === 'class_teachers') await a.q.query('delete from class_teachers where class_id = $1 and user_id = $2', [i.entity_id, i.link_user]);
      else if (i.entity === 'learner_accounts') await a.q.query('delete from learner_accounts where user_id = $1', [i.entity_id]);
      else if (i.entity === 'learner_account_requests') { if (!(await a.q.query(`delete from learner_account_requests where id = $1 and status = 'pending'`, [i.entity_id])).rowCount) throw Object.assign(new Error('in use'), { code: '23503' }); }
      else if (i.entity === 'users') { await a.q.query('delete from staff_profiles where user_id = $1', [i.entity_id]); await a.q.query('delete from users where id = $1', [i.entity_id]); }
      else if (i.entity === 'invoices') {
        // Invoices are never deleted: an untouched imported invoice is voided, a paid one blocks the rollback.
        if ((await a.q.query(`select 1 from payments where invoice_id = $1 and status <> 'failed'`, [i.entity_id])).rowCount) throw Object.assign(new Error('in use'), { code: '23503' });
        await a.q.query(`insert into invoice_voids (invoice_id, tenant_id, reason, actor_id) values ($1,$2,'Import rolled back',$3)`, [i.entity_id, a.p.tenantId, a.p.userId]);
      } else await a.q.query(`delete from ${i.entity} where id = $1`, [i.entity_id]);
    }
  } catch (e: any) {
    await a.q.query('rollback to savepoint rb');
    if (e.code === '23503') throw new ApiError(409, 'in_use', 'Some of these records have been used since the import (attendance, payments, sign-ins), so the batch can no longer be undone as a whole');
    throw e;
  }
  await a.q.query(`update import_batches set status = 'rolled_back', rolled_back_at = now() where id = $1`, [b.id]);
  await a.audit('import.rollback', 'import_batch', b.id, { kind: b.kind, removed: items.length });
  return { rolledBack: true, removed: items.length };
}

const chosenColumns = (raw: string | undefined): Record<string, string> => {
  if (!raw) return {};
  let v: unknown;
  try { v = JSON.parse(raw); } catch { throw bad('map must be JSON'); }
  if (!v || typeof v !== 'object' || Array.isArray(v) || !Object.values(v).every((s) => typeof s === 'string' && s.length <= 100)) throw bad('map must be an object of field to column name');
  return v as Record<string, string>;
};
export const kindOf = (v: unknown) => { if (!KINDS.includes(v as Kind)) throw bad(`kind must be one of ${KINDS.join(', ')}`); return v as Kind; };

export function importsModule(k: Kernel, opts: { db: { query: (s: string, v?: unknown[]) => Promise<any> }; mailer: Mailer; siteUrl: string }) {
  const ADMIN = ['owner', 'registrar'] as const;

  k.secure('get', '/imports/templates', [...ADMIN], 'The header row and a plain-English description of each import kind', async () => ({ templates: TEMPLATES, help: KIND_HELP }));
  k.secure('post', '/imports/preview', [...ADMIN], 'Check a CSV and store it as a batch (nothing is created yet). Body is the CSV; ?kind=learners|guardians|staff|classes|fees|links|enrolments', async (x) =>
    x.c.json(await previewImport(x, kindOf(x.qs('kind')), await x.c.req.text(), chosenColumns(x.qs('map'))), 201));
  k.secure('post', '/imports/:id/apply', [...ADMIN], 'Create everything in a clean batch, all or nothing. ?invite=1 emails new accounts a link to choose a password', async (x) => {
    const r = await applyBatch(x, x.param('id'));
    let invited = 0;
    if (x.qs('invite') === '1' && r.newAccounts.length && opts.mailer.configured) {
      const inst = (await x.q.query('select name from tenants where id = $1', [x.p.tenantId])).rows[0]?.name ?? 'Your school';
      // password_resets is not tenant-scoped, and the new users must exist first, so invites go out through the pool once this request has committed.
      invited = r.newAccounts.length;
      x.after(() => sendInvites(opts.db, opts.mailer, opts.siteUrl, inst, r.newAccounts));
    }
    return { applied: true, created: r.created, newAccounts: r.newAccounts.length, invited, mailConfigured: opts.mailer.configured };
  });
  // Rollback is allowed only while nothing else refers to the imported rows; the foreign keys are the check.
  k.secure('post', '/imports/:id/rollback', [...ADMIN], 'Undo an applied batch while none of its rows have been used', async (x) => rollbackBatch(x, x.param('id')));
  k.secure('get', '/imports', [...ADMIN], 'Import batches, newest first', async ({ q, p }) => ({
    batches: (await q.query(`select b.id, b.kind, b.status, b.row_count as "rows", jsonb_array_length(b.issues)::int as "issueCount", u.name as "by", b.created_at as "createdAt" from import_batches b join users u on u.id = b.created_by where b.tenant_id = $1 order by b.created_at desc limit 50`, [p.tenantId])).rows }));
  k.secure('get', '/imports/:id', [...ADMIN], 'One batch with its issues', async (x) => {
    const b = (await x.q.query(`select id, kind, status, row_count as "rows", issues, created_at as "createdAt" from import_batches where id::text = $1 and tenant_id = $2`, [uuid(x.param('id'), 'id'), x.p.tenantId])).rows[0];
    if (!b) throw new ApiError(404, 'not_found', 'Batch not found');
    return b;
  });
}
