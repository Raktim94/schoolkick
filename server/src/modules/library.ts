import { ApiError } from '../kernel.ts';
import type { Kernel } from '../kernel.ts';
import { bad, isoDay, shiftDay, str, todayIn, uuid } from '../validate.ts';
import { enqueueForGuardians } from '../notify.ts';
import { nextNumber } from '../numbering.ts';

const STAFF = ['owner', 'registrar'] as const;

export function libraryModule(k: Kernel) {
  const settings = async (q: any, t: string) => (await q.query('select fine_per_day_minor::int as fine, loan_days as days from library_settings where tenant_id = $1', [t])).rows[0] ?? { fine: 0, days: 14 };
  k.secure('put', '/library/settings', ['owner'], 'Set the loan period and the fine per overdue day (0 = no fines)', async (x) => {
    const b = await x.body(), fine = Number(b.finePerDayMinor), days = Number(b.loanDays);
    if (!Number.isInteger(fine) || fine < 0 || fine > 1_000_000) throw bad('finePerDayMinor must be a whole number, 0 or more');
    if (!Number.isInteger(days) || days < 1 || days > 120) throw bad('loanDays must be 1 to 120');
    await x.q.query(`insert into library_settings (tenant_id, fine_per_day_minor, loan_days) values ($1,$2,$3) on conflict (tenant_id) do update set fine_per_day_minor = $2, loan_days = $3`, [x.p.tenantId, fine, days]);
    return { finePerDayMinor: fine, loanDays: days };
  });
  k.secure('get', '/library/settings', [...STAFF], 'Library settings', async ({ q, p }) => { const s = await settings(q, p.tenantId); return { finePerDayMinor: s.fine, loanDays: s.days }; });

  k.secure('post', '/library/books', [...STAFF], 'Add a title with its first copies (barcodes)', async (x) => {
    const b = await x.body();
    const codes: string[] = Array.isArray(b.barcodes) ? b.barcodes.map((c: unknown) => str(c, 'barcode', 1, 40)) : b.barcode ? [str(b.barcode, 'barcode', 1, 40)] : [];
    if (codes.length > 50) throw bad('Add at most 50 copies at once');
    const r = await x.q.query('insert into library_books (tenant_id, title, author, isbn) values ($1,$2,$3,$4) returning id', [x.p.tenantId, str(b.title, 'title', 1, 200), b.author ? str(b.author, 'author', 1, 120) : null, b.isbn ? str(b.isbn, 'isbn', 5, 20) : null]);
    for (const c of codes) await x.q.query('insert into library_copies (tenant_id, book_id, barcode) values ($1,$2,$3)', [x.p.tenantId, r.rows[0].id, c]).catch((e) => { if (e.code === '23505') throw bad(`Barcode ${c} is already used`); throw e; });
    return x.c.json({ id: r.rows[0].id, copies: codes.length }, 201);
  });
  k.secure('post', '/library/copies', [...STAFF], 'Add a copy of an existing title', async (x) => {
    const b = await x.body();
    const r = await x.q.query(`insert into library_copies (tenant_id, book_id, barcode) select $1, id, $3 from library_books where id = $2 and tenant_id = $1 returning id`, [x.p.tenantId, uuid(b.bookId, 'bookId'), str(b.barcode, 'barcode', 1, 40)])
      .catch((e) => { if (e.code === '23505') throw bad('That barcode is already used'); throw e; });
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Title not found');
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/library/books', [...STAFF, 'teacher'], 'Catalogue with copies available (search by title, author or ISBN)', async (x) => ({
    books: (await x.q.query(`select b.id, b.title, b.author, b.isbn,
      (select count(*)::int from library_copies c where c.book_id = b.id and not c.lost) as copies,
      (select count(*)::int from library_copies c where c.book_id = b.id and not c.lost and not exists (select 1 from library_loans l where l.copy_id = c.id and l.returned_on is null)) as available
      from library_books b where b.tenant_id = $1 and ($2::text is null or b.title ilike '%' || $2 || '%' or b.author ilike '%' || $2 || '%' or b.isbn = $2) order by b.title limit 200`, [x.p.tenantId, x.qs('q') ?? null])).rows }));

  k.secure('post', '/library/issue', [...STAFF], 'Issue a copy by barcode to a learner', async (x) => {
    const b = await x.body(), s = await settings(x.q, x.p.tenantId), today = todayIn(x.p.timezone);
    const copy = (await x.q.query('select id, lost from library_copies where barcode = $1 and tenant_id = $2', [str(b.barcode, 'barcode', 1, 40), x.p.tenantId])).rows[0];
    if (!copy || copy.lost) throw new ApiError(404, 'not_found', 'No available copy with that barcode');
    const learner = (await x.q.query('select id from learners where id::text = $1 and tenant_id = $2 and not archived', [uuid(b.learnerId, 'learnerId'), x.p.tenantId])).rows[0];
    if (!learner) throw new ApiError(404, 'not_found', 'Learner not found');
    const r = await x.q.query('insert into library_loans (tenant_id, copy_id, learner_id, issued_on, due_on) values ($1,$2,$3,$4,$5) returning id, due_on::text as "dueOn"', [x.p.tenantId, copy.id, learner.id, today, shiftDay(today, s.days)])
      .catch((e) => { if (e.code === '23505') throw new ApiError(409, 'already_issued', 'That copy is already out'); throw e; });
    await x.audit('library.issue', 'loan', r.rows[0].id);
    return x.c.json(r.rows[0], 201);
  });
  k.secure('post', '/library/return', [...STAFF], 'Return a copy by barcode; a fine invoice is raised if it is late', async (x) => {
    const b = await x.body(), s = await settings(x.q, x.p.tenantId), today = todayIn(x.p.timezone);
    const loan = (await x.q.query(`select l.id, l.learner_id, l.due_on::text as due from library_loans l join library_copies c on c.id = l.copy_id where c.barcode = $1 and l.tenant_id = $2 and l.returned_on is null for update of l`, [str(b.barcode, 'barcode', 1, 40), x.p.tenantId])).rows[0];
    if (!loan) throw new ApiError(404, 'not_found', 'That copy is not out');
    const late = Math.max(0, Math.round((Date.parse(today) - Date.parse(loan.due)) / 86_400_000));
    let invoiceId: string | null = null, fine = 0;
    if (late > 0 && s.fine > 0 && loan.learner_id) {
      fine = late * s.fine;
      const cur = (await x.q.query('select currency from tenants where id = $1', [x.p.tenantId])).rows[0].currency;
      const number = await nextNumber(x.q, x.p.tenantId, 'invoice', 'INV');
      invoiceId = (await x.q.query(`insert into invoices (tenant_id, learner_id, number, kind, description, currency, amount_minor, due_date, created_by) values ($1,$2,$3,'other',$4,$5,$6,$7,$8) returning id`,
        [x.p.tenantId, loan.learner_id, number, `Library fine: ${late} day(s) late`, cur, fine, shiftDay(today, 14), x.p.userId])).rows[0].id;
    }
    await x.q.query('update library_loans set returned_on = $2, fine_invoice_id = $3 where id = $1', [loan.id, today, invoiceId]);
    await x.audit('library.return', 'loan', loan.id, { lateDays: late, fineMinor: fine });
    return { lateDays: late, fineMinor: fine, invoiceId };
  });
  k.secure('get', '/library/loans', [...STAFF], 'Books out now; ?overdue=1 for late ones only', async (x) => ({
    loans: (await x.q.query(`select l.id, b.title, c.barcode, lr.name as learner, l.issued_on::text as "issuedOn", l.due_on::text as "dueOn", l.due_on < (now() at time zone $2)::date as overdue
      from library_loans l join library_copies c on c.id = l.copy_id join library_books b on b.id = c.book_id left join learners lr on lr.id = l.learner_id
      where l.tenant_id = $1 and l.returned_on is null and ($3::text is distinct from '1' or l.due_on < (now() at time zone $2)::date) order by l.due_on limit 300`, [x.p.tenantId, x.p.timezone, x.qs('overdue') ?? null])).rows }));
  k.secure('post', '/library/overdue-notices', [...STAFF], 'Tell families about overdue books (once a day per loan)', async (x) => {
    const rows = (await x.q.query(`select id, learner_id from library_loans where tenant_id = $1 and returned_on is null and learner_id is not null and due_on < (now() at time zone $2)::date`, [x.p.tenantId, x.p.timezone])).rows;
    let queued = 0;
    for (const l of rows) queued += (await enqueueForGuardians(x.q, x.p.tenantId, l.learner_id, 'library_overdue', `lib:${l.id}:${todayIn(x.p.timezone)}`)).rowCount ?? 0;
    return { overdue: rows.length, queued };
  });
  k.secure('post', '/library/reservations', [...STAFF], 'Reserve a title for a learner', async (x) => {
    const b = await x.body();
    const r = await x.q.query(`insert into library_reservations (tenant_id, book_id, learner_id) select $1, b.id, l.id from library_books b, learners l where b.id::text = $2 and b.tenant_id = $1 and l.id::text = $3 and l.tenant_id = $1 returning id`, [x.p.tenantId, uuid(b.bookId, 'bookId'), uuid(b.learnerId, 'learnerId')]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Title or learner not found');
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/library/reservations', [...STAFF], 'Open reservations', async ({ q, p }) => ({
    reservations: (await q.query(`select r.id, b.title, l.name as learner, r.created_at as "createdAt" from library_reservations r join library_books b on b.id = r.book_id join learners l on l.id = r.learner_id where r.tenant_id = $1 and not r.fulfilled order by r.created_at`, [p.tenantId])).rows }));
  k.secure('post', '/library/copies/:barcode/lost', [...STAFF], 'Mark a copy lost (stock verification)', async (x) => {
    const r = await x.q.query('update library_copies set lost = true where barcode = $1 and tenant_id = $2 returning id', [x.param('barcode'), x.p.tenantId]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Copy not found');
    await x.audit('library.lost', 'copy', r.rows[0].id);
    return { ok: true };
  });
  k.secure('get', '/library/stock', [...STAFF], 'Stock verification: every copy and whether it is on the shelf, out or lost', async ({ q, p }) => ({
    copies: (await q.query(`select c.barcode, b.title, case when c.lost then 'lost' when exists (select 1 from library_loans l where l.copy_id = c.id and l.returned_on is null) then 'out' else 'shelf' end as state
      from library_copies c join library_books b on b.id = c.book_id where c.tenant_id = $1 order by c.barcode limit 2000`, [p.tenantId])).rows }));
}
