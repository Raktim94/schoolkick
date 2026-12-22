import { ApiError, mustExist } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, isoDay, str, uuid } from '../validate.ts';
import { postManualPayment } from '../fees/payments.ts';

const STAFF = ['owner', 'registrar'] as const;
const dupe = (m: string) => (e: any) => { if (e.code === '23505') throw bad(m); throw e; };
/** CGPA and backlog count from the latest grade per registration. */
const ACADEMICS = `select l.id as learner_id,
    coalesce(round((sum(c.credits * r.points) / nullif(sum(c.credits), 0))::numeric, 2), 0)::float8 as cgpa, (count(*) filter (where r.passing is false))::int as backlogs
  from learners l left join registrations g on g.learner_id = l.id and g.state = 'registered'
  left join (select distinct on (registration_id) registration_id, points, passing from course_results order by registration_id, id desc) r on r.registration_id = g.id
  left join sections s on s.id = g.section_id left join courses c on c.id = s.course_id where l.tenant_id = $1 group by l.id`;

export function placementsModule(k: Kernel) {
  const consented = async (x: Ctx, learnerId: string) => (await x.q.query('select granted from placement_consents where learner_id = $1 and tenant_id = $2 order by id desc limit 1', [learnerId, x.p.tenantId])).rows[0]?.granted === true;
  const learnerOk = async (x: Ctx, id: unknown) => { const l = (await x.q.query('select id from learners where id::text = $1 and tenant_id = $2', [uuid(id, 'learnerId'), x.p.tenantId])).rows[0]; if (!l) throw new ApiError(404, 'not_found', 'Learner not found'); return l.id as string; };

  k.secure('post', '/placements/companies', [...STAFF], 'Add a company', async (x) => {
    const b = await x.body();
    return x.c.json({ id: (await x.q.query('insert into companies (tenant_id, name, sector, contact) values ($1,$2,$3,$4) returning id', [x.p.tenantId, str(b.name, 'name', 2, 120), b.sector ? str(b.sector, 'sector', 1, 80) : null, b.contact ? str(b.contact, 'contact', 1, 200) : null]).catch(dupe('That company already exists'))).rows[0].id }, 201);
  });
  k.secure('get', '/placements/companies', [...STAFF], 'Companies', async ({ q, p }) => ({ companies: (await q.query('select id, name, sector, contact from companies where tenant_id = $1 order by name', [p.tenantId])).rows }));
  k.secure('post', '/placements/drives', [...STAFF], 'Open a recruitment drive with eligibility rules', async (x) => {
    const b = await x.body();
    const r = await x.q.query(`insert into drives (tenant_id, company_id, role_title, drive_on, min_cgpa, max_backlogs, programme_id, created_by) select $1, c.id, $3, $4, $5, $6, $7, $8 from companies c where c.id::text = $2 and c.tenant_id = $1 returning id`,
      [x.p.tenantId, uuid(b.companyId, 'companyId'), str(b.roleTitle, 'roleTitle', 2, 120), isoDay(b.driveOn, 'driveOn'), b.minCgpa ?? null, b.maxBacklogs ?? null, b.programmeId ? uuid(b.programmeId, 'programmeId') : null, x.p.userId]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'Company not found');
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/placements/drives', [...STAFF], 'Drives with application and offer counts', async ({ q, p }) => ({
    drives: (await q.query(`select d.id, c.name as company, d.role_title as "roleTitle", d.drive_on::text as "driveOn", d.min_cgpa::float8 as "minCgpa", d.max_backlogs as "maxBacklogs", d.status,
      (select count(*)::int from drive_applications a where a.drive_id = d.id) as applications, (select count(*)::int from drive_applications a where a.drive_id = d.id and a.status in ('offered','joined')) as offers
      from drives d join companies c on c.id = d.company_id where d.tenant_id = $1 order by d.drive_on desc`, [p.tenantId])).rows }));

  // ---- consent: nothing about a learner reaches a company without it ----
  k.secure('post', '/placements/consent', [...STAFF], 'Record that a learner agreed (or withdrew agreement) to share their details with recruiters', async (x) => {
    const b = await x.body();
    if (typeof b.granted !== 'boolean') throw bad('granted must be true or false');
    const lid = await learnerOk(x, b.learnerId);
    await x.q.query('insert into placement_consents (tenant_id, learner_id, granted, given_by, recorded_by) values ($1,$2,$3,$4,$5)', [x.p.tenantId, lid, b.granted, str(b.givenBy, 'givenBy', 2, 120), x.p.userId]);
    await x.audit('placement.consent', 'learner', lid, { granted: b.granted });
    return x.c.json({ ok: true }, 201);
  });
  k.secure('post', '/placements/drives/:id/apply', [...STAFF], 'Apply a learner to a drive (eligibility is checked)', async (x) => {
    const b = await x.body(), d = (await x.q.query(`select id, min_cgpa::float8 as "minCgpa", max_backlogs as "maxBacklogs", programme_id, status from drives where id::text = $1 and tenant_id = $2`, [uuid(x.param('id'), 'id'), x.p.tenantId])).rows[0];
    if (!d || d.status !== 'open') throw new ApiError(404, 'not_found', 'No open drive with that id');
    const lid = await learnerOk(x, b.learnerId);
    if (!(await consented(x, lid))) throw new ApiError(409, 'no_consent', 'This learner has not agreed to share their details with recruiters. Record their consent first.');
    const a = (await x.q.query(`select * from (${ACADEMICS}) t where t.learner_id = $2`, [x.p.tenantId, lid])).rows[0] ?? { cgpa: 0, backlogs: 0 };
    const why: string[] = [];
    if (d.minCgpa != null && a.cgpa < d.minCgpa) why.push(`CGPA ${a.cgpa} is below ${d.minCgpa}`);
    if (d.maxBacklogs != null && a.backlogs > d.maxBacklogs) why.push(`${a.backlogs} backlogs is above ${d.maxBacklogs}`);
    if (d.programme_id && !(await x.q.query('select 1 from learner_programmes where learner_id = $1 and programme_id = $2', [lid, d.programme_id])).rowCount) why.push('not in the programme this drive is for');
    if (why.length) throw new ApiError(409, 'not_eligible', `Not eligible: ${why.join('; ')}`);
    const r = await x.q.query('insert into drive_applications (tenant_id, drive_id, learner_id) values ($1,$2,$3) returning id', [x.p.tenantId, d.id, lid]).catch(dupe('Already applied to this drive'));
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('post', '/placements/applications/:id/status', [...STAFF], 'Shortlist, offer, reject or mark joined', async (x) => {
    const b = await x.body();
    if (!['shortlisted', 'offered', 'rejected', 'joined'].includes(String(b.status))) throw bad('status must be shortlisted, offered, rejected or joined');
    if (b.status === 'offered' && !(Number.isInteger(Number(b.offerMinor)) && Number(b.offerMinor) > 0)) throw bad('An offer needs offerMinor (annual pay, minor units)');
    if (!(await x.q.query('update drive_applications set status = $3, offer_minor = coalesce($4, offer_minor), updated_at = now() where id::text = $1 and tenant_id = $2 returning id', [x.param('id'), x.p.tenantId, b.status, b.offerMinor ?? null])).rowCount) throw new ApiError(404, 'not_found', 'Application not found');
    return { ok: true };
  });
  // What a company may see: only learners who consented and are shortlisted or beyond. Names and grades, no contact or family data.
  k.secure('get', '/placements/drives/:id/candidates', [...STAFF], 'The shortlist as it would be shared with the company (consented learners only)', async (x) => {
    await mustExist(x, 'drives', x.param('id'), 'Drive');
    await x.audit('placement.share', 'drive', x.param('id'));
    return { candidates: (await x.q.query(`select l.name, ac.cgpa, a.status from drive_applications a join learners l on l.id = a.learner_id join (${ACADEMICS}) ac on ac.learner_id = l.id
      where a.drive_id::text = $2 and a.tenant_id = $1 and a.status <> 'rejected' and coalesce((select granted from placement_consents c where c.learner_id = a.learner_id order by c.id desc limit 1), false) order by ac.cgpa desc`, [x.p.tenantId, x.param('id')])).rows };
  });
  k.secure('get', '/placements/stats', [...STAFF], 'Placement statistics', async ({ q, p }) => ({
    stats: (await q.query(`select count(distinct a.learner_id) filter (where a.status in ('offered','joined'))::int as "learnersPlaced", count(*) filter (where a.status in ('offered','joined'))::int as offers, count(*)::int as applications,
      coalesce(max(a.offer_minor),0)::float8 as "highestOffer", coalesce(round(avg(a.offer_minor) filter (where a.status in ('offered','joined'))),0)::float8 as "averageOffer" from drive_applications a where a.tenant_id = $1`, [p.tenantId])).rows[0] }));

  // ---- alumni, listed only with consent ----
  k.secure('put', '/placements/alumni', [...STAFF], 'Record an alumnus; they appear in the directory only if they agreed', async (x) => {
    const b = await x.body(), lid = await learnerOk(x, b.learnerId);
    if (b.showInDirectory === true && !(await consented(x, lid))) throw new ApiError(409, 'no_consent', 'Record the learner’s consent before listing them in the directory');
    await x.q.query(`insert into alumni (learner_id, tenant_id, graduated_on, employer, role_title, show_in_directory) values ($1,$2,$3,$4,$5,$6)
      on conflict (learner_id) do update set graduated_on = excluded.graduated_on, employer = excluded.employer, role_title = excluded.role_title, show_in_directory = excluded.show_in_directory, updated_at = now()`,
      [lid, x.p.tenantId, b.graduatedOn ? isoDay(b.graduatedOn, 'graduatedOn') : null, b.employer ? str(b.employer, 'employer', 1, 120) : null, b.roleTitle ? str(b.roleTitle, 'roleTitle', 1, 120) : null, b.showInDirectory === true]);
    return { ok: true };
  });
  k.secure('get', '/placements/alumni', [...STAFF], 'Alumni directory (only people who agreed to be listed, and still agree)', async ({ q, p }) => ({
    alumni: (await q.query(`select l.name, a.graduated_on::text as "graduatedOn", a.employer, a.role_title as "roleTitle" from alumni a join learners l on l.id = a.learner_id where a.tenant_id = $1 and a.show_in_directory
      and coalesce((select granted from placement_consents c where c.learner_id = a.learner_id order by c.id desc limit 1), false) order by l.name`, [p.tenantId])).rows }));

  // ---- external scholarships, paid into the fee account ----
  k.secure('post', '/placements/scholarships', [...STAFF, 'finance'], 'Track an external scholarship', async (x) => {
    const b = await x.body(), amt = Number(b.amountMinor);
    if (!Number.isInteger(amt) || amt <= 0) throw bad('amountMinor must be a positive whole number');
    return x.c.json({ id: (await x.q.query('insert into external_scholarships (tenant_id, learner_id, provider, amount_minor, created_by) values ($1,$2,$3,$4,$5) returning id', [x.p.tenantId, await learnerOk(x, b.learnerId), str(b.provider, 'provider', 2, 120), amt, x.p.userId])).rows[0].id }, 201);
  });
  k.secure('post', '/placements/scholarships/:id/received', [...STAFF, 'finance'], 'Mark the scholarship money as received', async (x) => {
    if (!(await x.q.query(`update external_scholarships set status = 'received' where id::text = $1 and tenant_id = $2 and status = 'pledged' returning id`, [x.param('id'), x.p.tenantId])).rowCount) throw new ApiError(409, 'bad_state', 'Only a pledged scholarship can be marked received');
    return { ok: true };
  });
  k.secure('post', '/placements/scholarships/:id/disburse', [...STAFF, 'finance'], 'Apply received scholarship money to an invoice as a receipted payment', async (x) => {
    const b = await x.body(), s = (await x.q.query(`select id, learner_id, provider, amount_minor::float8 as amt from external_scholarships where id::text = $1 and tenant_id = $2 and status = 'received' for update`, [x.param('id'), x.p.tenantId])).rows[0];
    if (!s) throw new ApiError(409, 'bad_state', 'Only a scholarship marked received can be disbursed');
    const inv = (await x.q.query(`select i.id, i.currency, i.amount_minor::float8 - coalesce((select sum(p.amount_minor) from payments p where p.invoice_id = i.id and p.status = 'settled'),0)::float8 as due,
        exists (select 1 from invoice_voids v where v.invoice_id = i.id) as voided from invoices i where i.id::text = $1 and i.tenant_id = $2 and i.learner_id = $3`, [uuid(b.invoiceId, 'invoiceId'), x.p.tenantId, s.learner_id])).rows[0];
    if (!inv || inv.voided) throw new ApiError(404, 'not_found', 'That learner has no open invoice with that id');
    const pay = Math.min(s.amt, inv.due);
    if (pay <= 0) throw new ApiError(409, 'settled', 'That invoice has nothing outstanding');
    if (pay < s.amt) throw new ApiError(409, 'partial', `The scholarship (${s.amt}) is more than the invoice balance (${inv.due}). Pick a bigger invoice.`);
    const rc = await postManualPayment(x.q, x.p.tenantId, inv, pay, 'bank_transfer', `Scholarship: ${s.provider}`, x.p.userId);
    await x.q.query(`update external_scholarships set status = 'disbursed', disbursed_invoice_id = $2 where id = $1`, [s.id, inv.id]);
    await x.audit('scholarship.disburse', 'invoice', inv.id, { scholarshipId: s.id });
    return { receiptId: rc.id, receiptNumber: rc.number };
  });
  k.secure('get', '/placements/scholarships', [...STAFF, 'finance'], 'External scholarships', async ({ q, p }) => ({
    scholarships: (await q.query(`select s.id, l.name as learner, s.provider, s.amount_minor::float8 as "amountMinor", s.status from external_scholarships s join learners l on l.id = s.learner_id where s.tenant_id = $1 order by s.created_at desc`, [p.tenantId])).rows }));
}
