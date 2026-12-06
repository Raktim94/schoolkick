import { randomBytes, randomUUID } from 'node:crypto';
import { hashPassword } from '../auth.ts';
import { parseCsv } from '../csv.ts';
import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, uuid } from '../validate.ts';
import { nextNumber } from '../numbering.ts';

const KINDS = ['learners', 'guardians', 'staff', 'classes', 'fees'] as const;
type Kind = (typeof KINDS)[number];
type Issue = { row: number; field: string; message: string };
const TEMPLATES: Record<Kind, string> = {
  learners: 'name,external_id,guardian_email',
  guardians: 'name,email',
  staff: 'name,email,role,employee_no,designation',
  classes: 'name',
  fees: 'external_id,kind,description,amount_minor,due_date',
};
const STAFF_ROLES = ['teacher', 'registrar', 'finance'];
const FEE_KINDS = ['admission', 'tuition', 'exam', 'transport', 'other'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Check every row of a file against what is already in the school. Returns clean rows and every issue found. */
async function validate(x: Ctx, kind: Kind, grid: string[][]) {
  const head = (grid.shift() ?? []).map((h) => h.trim().toLowerCase());
  const REQUIRED: Record<Kind, string[]> = { learners: ['name'], guardians: ['name', 'email'], staff: ['name', 'email'], classes: ['name'], fees: ['external_id', 'amount_minor', 'due_date'] };
  const missing = REQUIRED[kind].filter((c) => !head.includes(c));
  if (missing.length) throw bad(`The file needs a header row with: ${TEMPLATES[kind]} (missing ${missing.join(', ')})`);
  if (grid.length > 2000) throw bad('Import at most 2000 rows at a time');
  const get = (r: string[], n: string) => (head.indexOf(n) >= 0 ? r[head.indexOf(n)] ?? '' : '').trim();
  const t = x.p.tenantId, issues: Issue[] = [], rows: Record<string, unknown>[] = [], seen = new Set<string>();
  const flag = (row: number, field: string, message: string) => issues.push({ row, field, message });
  const dupInFile = (row: number, field: string, v: string) => { const key = `${field}:${v.toLowerCase()}`; if (seen.has(key)) flag(row, field, `${v} appears twice in this file`); seen.add(key); };
  const one = async (sql: string, p: unknown[]) => new Set((await x.q.query(sql, p)).rows.map((r) => String(r.v).toLowerCase()));
  let existing = new Set<string>(), guardians = new Map<string, string>(), learners = new Map<string, string>();
  const col = (n: string) => grid.map((r) => get(r, n)).filter(Boolean);
  if (kind === 'learners') {
    existing = await one('select external_id as v from learners where tenant_id = $1 and external_id = any($2)', [t, col('external_id')]);
    guardians = new Map((await x.q.query(`select lower(email) e, id from users where tenant_id = $1 and 'guardian' = any(roles) and lower(email) = any($2)`, [t, col('guardian_email').map((e) => e.toLowerCase())])).rows.map((r) => [r.e, r.id]));
  } else if (kind === 'guardians' || kind === 'staff') existing = await one('select lower(email) as v from users where tenant_id = $1 and lower(email) = any($2)', [t, col('email').map((e) => e.toLowerCase())]);
  else if (kind === 'classes') existing = await one('select name as v from classes where tenant_id = $1', [t]);
  else learners = new Map((await x.q.query('select external_id e, id from learners where tenant_id = $1 and external_id = any($2)', [t, col('external_id')])).rows.map((r) => [r.e, r.id]));
  const empNos = kind === 'staff' ? await one('select employee_no as v from staff_profiles where tenant_id = $1 and employee_no = any($2)', [t, col('employee_no')]) : new Set<string>();
  grid.forEach((r, i) => {
    const row = i + 2, name = get(r, 'name');
    if (kind !== 'fees' && (name.length < 2 || name.length > 120)) flag(row, 'name', 'Name must be 2-120 characters');
    if (kind === 'learners') {
      const ext = get(r, 'external_id'), g = get(r, 'guardian_email').toLowerCase();
      if (ext) { if (existing.has(ext.toLowerCase())) flag(row, 'external_id', `Student ID ${ext} already exists`); dupInFile(row, 'external_id', ext); }
      if (g && !guardians.has(g)) flag(row, 'guardian_email', `No guardian account for ${g}`);
      rows.push({ name, ext, guardian: guardians.get(g) ?? null });
    } else if (kind === 'guardians' || kind === 'staff') {
      const em = get(r, 'email').toLowerCase(), role = kind === 'staff' ? (get(r, 'role') || 'teacher').toLowerCase() : 'guardian';
      if (!EMAIL.test(em)) flag(row, 'email', 'Not a valid email address');
      else { if (existing.has(em)) flag(row, 'email', `${em} already has an account`); dupInFile(row, 'email', em); }
      if (kind === 'staff') {
        if (!STAFF_ROLES.includes(role)) flag(row, 'role', `Role must be one of ${STAFF_ROLES.join(', ')}`);
        const emp = get(r, 'employee_no');
        if (emp) { if (empNos.has(emp.toLowerCase())) flag(row, 'employee_no', `Employee number ${emp} is already used`); dupInFile(row, 'employee_no', emp); }
      }
      rows.push({ name, email: em, role, employeeNo: get(r, 'employee_no') || null, designation: get(r, 'designation') || null });
    } else if (kind === 'classes') {
      if (existing.has(name.toLowerCase())) flag(row, 'name', `A class called ${name} already exists`);
      dupInFile(row, 'name', name);
      rows.push({ name });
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
  return { rows, issues };
}

export function importsModule(k: Kernel) {
  const ADMIN = ['owner', 'registrar'] as const;
  const kindOf = (v: unknown) => { if (!KINDS.includes(v as Kind)) throw bad(`kind must be one of ${KINDS.join(', ')}`); return v as Kind; };
  const allowed = (x: Ctx, kind: Kind) => { if (kind === 'fees' && !x.p.roles.some((r: string) => r === 'owner')) throw new ApiError(403, 'forbidden', 'Only an owner can import fees'); if (kind === 'staff' && !x.p.roles.includes('owner')) throw new ApiError(403, 'forbidden', 'Only an owner can import staff'); };

  k.secure('get', '/imports/templates', [...ADMIN], 'The header row each import kind expects', async () => ({ templates: TEMPLATES }));
  k.secure('post', '/imports/preview', [...ADMIN], 'Check a CSV and store it as a batch (nothing is created yet). Body is the CSV; ?kind=learners|guardians|staff|classes|fees', async (x) => {
    const kind = kindOf(x.qs('kind')); allowed(x, kind);
    const { rows, issues } = await validate(x, kind, parseCsv(await x.c.req.text()));
    const r = await x.q.query('insert into import_batches (tenant_id, kind, row_count, issues, payload, created_by) values ($1,$2,$3,$4,$5,$6) returning id', [x.p.tenantId, kind, rows.length, JSON.stringify(issues), JSON.stringify(rows), x.p.userId]);
    await x.audit('import.preview', 'import_batch', r.rows[0].id, { kind, rows: rows.length, issues: issues.length });
    return x.c.json({ batchId: r.rows[0].id, kind, rows: rows.length, issues, canApply: !issues.length && rows.length > 0 }, 201);
  });
  k.secure('post', '/imports/:id/apply', [...ADMIN], 'Create everything in a clean batch, all or nothing', async (x) => {
    const b = (await x.q.query(`select id, kind, payload, issues from import_batches where id::text = $1 and tenant_id = $2 and status = 'previewed' for update`, [x.param('id'), x.p.tenantId])).rows[0];
    if (!b) throw new ApiError(404, 'not_found', 'No previewed batch with that id');
    allowed(x, b.kind);
    if (b.issues.length || !b.payload.length) throw new ApiError(409, 'has_issues', 'Fix the file and preview it again; this batch has problems');
    const t = x.p.tenantId, items: [string, string, string | null][] = [];
    if (b.kind === 'fees') {
      const cur = (await x.q.query('select currency from tenants where id = $1', [t])).rows[0].currency;
      for (const r of b.payload) { const id = (await x.q.query(`insert into invoices (tenant_id, learner_id, number, kind, description, currency, amount_minor, due_date, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [t, r.learnerId, await nextNumber(x.q, t, 'invoice', 'INV'), r.kind, r.description, cur, r.amount, r.due, x.p.userId])).rows[0].id; items.push(['invoices', id, null]); }
    } else if (b.kind === 'classes') {
      for (const r of b.payload) items.push(['classes', (await x.q.query('insert into classes (tenant_id, name) values ($1,$2) returning id', [t, r.name])).rows[0].id, null]);
    } else if (b.kind === 'learners') {
      for (const r of b.payload) {
        const id = (await x.q.query('insert into learners (id, tenant_id, name, external_id) values ($1,$2,$3,nullif($4,\'\')) returning id', [randomUUID(), t, r.name, r.ext])).rows[0].id;
        items.push(['learners', id, null]);
        if (r.guardian) { await x.q.query('insert into guardianships (tenant_id, user_id, learner_id) values ($1,$2,$3)', [t, r.guardian, id]); items.push(['guardianships', id, r.guardian]); }
      }
    } else {
      for (const r of b.payload) {
        // Nobody knows these passwords: people choose their own through "forgot password".
        const hash = await hashPassword(randomBytes(18).toString('base64url'));
        const id = (await x.q.query('insert into users (tenant_id, email, name, pw_hash, roles) values ($1,$2,$3,$4,$5) returning id', [t, r.email, r.name, hash, [r.role]])).rows[0].id;
        items.push(['users', id, null]);
        if (b.kind === 'staff') await x.q.query('insert into staff_profiles (user_id, tenant_id, employee_no, designation) values ($1,$2,$3,$4)', [id, t, r.employeeNo, r.designation]);
      }
    }
    for (let i = 0; i < items.length; i++) await x.q.query('insert into import_items (batch_id, tenant_id, seq, entity, entity_id, link_user) values ($1,$2,$3,$4,$5,$6)', [b.id, t, i, items[i]![0], items[i]![1], items[i]![2]]);
    await x.q.query(`update import_batches set status = 'applied', applied_at = now(), payload = '[]' where id = $1`, [b.id]);
    await x.audit('import.apply', 'import_batch', b.id, { kind: b.kind, created: items.length });
    return { applied: true, created: items.length };
  });
  // Rollback is allowed only while nothing else refers to the imported rows; the foreign keys are the check.
  k.secure('post', '/imports/:id/rollback', [...ADMIN], 'Undo an applied batch while none of its rows have been used', async (x) => {
    const b = (await x.q.query(`select id, kind from import_batches where id::text = $1 and tenant_id = $2 and status = 'applied' for update`, [x.param('id'), x.p.tenantId])).rows[0];
    if (!b) throw new ApiError(404, 'not_found', 'No applied batch with that id');
    allowed(x, b.kind);
    const items = (await x.q.query('select entity, entity_id, link_user from import_items where batch_id = $1 order by seq desc', [b.id])).rows;
    await x.q.query('savepoint rb');
    try {
      for (const i of items) {
        if (i.entity === 'guardianships') await x.q.query('delete from guardianships where learner_id = $1 and user_id = $2', [i.entity_id, i.link_user]);
        else if (i.entity === 'users') { await x.q.query('delete from staff_profiles where user_id = $1', [i.entity_id]); await x.q.query('delete from users where id = $1', [i.entity_id]); }
        else if (i.entity === 'invoices') {
          // Invoices are never deleted: an untouched imported invoice is voided, a paid one blocks the rollback.
          if ((await x.q.query(`select 1 from payments where invoice_id = $1 and status <> 'failed'`, [i.entity_id])).rowCount) throw Object.assign(new Error('in use'), { code: '23503' });
          await x.q.query(`insert into invoice_voids (invoice_id, tenant_id, reason, actor_id) values ($1,$2,'Import rolled back',$3)`, [i.entity_id, x.p.tenantId, x.p.userId]);
        } else await x.q.query(`delete from ${i.entity} where id = $1`, [i.entity_id]);
      }
    } catch (e: any) {
      await x.q.query('rollback to savepoint rb');
      if (e.code === '23503') throw new ApiError(409, 'in_use', 'Some of these records have been used since the import (attendance, payments, sign-ins), so the batch can no longer be undone as a whole');
      throw e;
    }
    await x.q.query(`update import_batches set status = 'rolled_back', rolled_back_at = now() where id = $1`, [b.id]);
    await x.audit('import.rollback', 'import_batch', b.id, { kind: b.kind, removed: items.length });
    return { rolledBack: true, removed: items.length };
  });
  k.secure('get', '/imports', [...ADMIN], 'Import batches, newest first', async ({ q, p }) => ({
    batches: (await q.query(`select b.id, b.kind, b.status, b.row_count as "rows", jsonb_array_length(b.issues)::int as "issueCount", u.name as "by", b.created_at as "createdAt" from import_batches b join users u on u.id = b.created_by where b.tenant_id = $1 order by b.created_at desc limit 50`, [p.tenantId])).rows }));
  k.secure('get', '/imports/:id', [...ADMIN], 'One batch with its issues', async (x) => {
    const b = (await x.q.query(`select id, kind, status, row_count as "rows", issues, created_at as "createdAt" from import_batches where id::text = $1 and tenant_id = $2`, [uuid(x.param('id'), 'id'), x.p.tenantId])).rows[0];
    if (!b) throw new ApiError(404, 'not_found', 'Batch not found');
    return b;
  });
}
