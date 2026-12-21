import type { Ctx, Kernel } from '../kernel.ts';

/** A typed character is a character, never a pattern: escape LIKE's own wildcards. */
const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
const LIMIT = 8;
type Hit = { id: string; title: string; subtitle?: string; matched: string; to: string };

/**
 * Search over records: learners, staff and invoices. What a person can find follows what they may open:
 * administrators and registrars find learners, staff and invoices; finance finds learners and invoices; a teacher only the learners of
 * their own classes; a parent only their own children and those children's invoices. Phone numbers match on digits only, are never
 * echoed back, and only administrators and registrars may search them (the search is recorded in the audit log without the number).
 * Row-level security still applies underneath, so another school's records can never appear.
 */
export function searchModule(k: Kernel) {
  k.secure('get', '/search', ['owner', 'registrar', 'finance', 'teacher', 'guardian'], 'Search learners, staff and invoices by name, admission number, phone or invoice number; results are limited to what your role may open', async (x) => {
    const q = (x.qs('q') ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (q.length < 2) return { q, groups: [] };
    const roles = x.p.roles as string[], office = roles.includes('owner') || roles.includes('registrar'), money = office || roles.includes('finance');
    const teacher = !office && !roles.includes('finance') && roles.includes('teacher'), parent = !office && roles.includes('guardian');
    const p = like(q.toLowerCase()), prefix = q.toLowerCase().replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    const digits = q.replace(/\D/g, ''), phone = office && /^[+\d\s().-]+$/.test(q) && digits.length >= 5 ? `%${digits}%` : null;
    const groups: { type: string; items: Hit[] }[] = [];

    // Each parameter is added only where it is used, so Postgres can infer every type.
    const args: unknown[] = [x.p.tenantId], arg = (v: unknown) => { args.push(v); return `$${args.length}`; };
    const run = async (sql: string) => (await x.q.query(sql, args.splice(0, args.length, x.p.tenantId))).rows;
    const P = () => arg(p);

    // learners
    let sql = '';
    {
      const pp = P(), pre = arg(prefix), ph = phone ? arg(phone) : null;
      const scope = office || money ? '' : teacher
        ? `and exists (select 1 from enrollments e join class_teachers ct on ct.class_id = e.class_id and ct.user_id = ${arg(x.p.userId)} where e.learner_id = l.id)`
        : parent ? `and exists (select 1 from guardianships g where g.learner_id = l.id and g.user_id = ${arg(x.p.userId)})` : 'and false';
      sql = `select l.id, l.name, l.external_id as "studentId",
              (select c.name from enrollments e join classes c on c.id = e.class_id where e.learner_id = l.id order by c.name limit 1) as class,
              case when lower(l.name) like ${pp} then 'Name' when lower(l.external_id) like ${pp} then 'Admission number' else 'Phone' end as matched
         from learners l
        where l.tenant_id = $1 and not l.archived ${scope}
          and (lower(l.name) like ${pp} or lower(l.external_id) like ${pp}
               ${ph ? `or exists (select 1 from emergency_contacts ec where ec.learner_id = l.id and ec.removed_at is null and ec.retain_until >= current_date and regexp_replace(ec.phone, '\\D', '', 'g') like ${ph})` : ''})
        order by (lower(l.name) like ${pre}) desc, l.name limit ${LIMIT}`;
    }
    const learners = await run(sql);
    if (learners.length) groups.push({ type: 'learner', items: learners.map((r): Hit => ({ id: r.id, title: r.name, subtitle: [r.class, r.studentId].filter(Boolean).join(' · ') || undefined, matched: r.matched === 'Phone' ? 'Emergency contact phone' : r.matched, to: `/learners/${r.id}` })) });
    if (learners.some((r) => r.matched === 'Phone')) await x.audit('search.phone', 'search', undefined, { results: learners.filter((r) => r.matched === 'Phone').length });

    // staff
    if (office) {
      const pp = P(), pre = arg(prefix), ph = phone ? arg(phone) : null;
      const staff = await run(
        `select u.id, u.name, u.email, sp.employee_no as "employeeNo",
                case when lower(u.name) like ${pp} then 'Name' when lower(u.email) like ${pp} then 'Email' when lower(sp.employee_no) like ${pp} then 'Employee number' else 'Phone' end as matched
           from users u left join staff_profiles sp on sp.user_id = u.id
          where u.tenant_id = $1 and u.active and u.roles && array['owner','registrar','teacher','finance']::text[]
            and (lower(u.name) like ${pp} or lower(u.email) like ${pp} or lower(sp.employee_no) like ${pp} ${ph ? `or regexp_replace(sp.phone, '\\D', '', 'g') like ${ph}` : ''})
          order by (lower(u.name) like ${pre}) desc, u.name limit ${LIMIT}`);
      if (staff.length) groups.push({ type: 'staff', items: staff.map((r): Hit => ({ id: r.id, title: r.name, subtitle: r.employeeNo ?? r.email, matched: r.matched, to: '/staff' })) });
    }

    // invoices
    if (money || parent) {
      const norm = q.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (norm.length >= 2) {
        const n = arg(`%${norm}%`), mine = parent ? `join guardianships g on g.learner_id = i.learner_id and g.user_id = ${arg(x.p.userId)}` : '';
        const invoices = await run(
          `select i.id, i.number, l.name as learner from invoices i join learners l on l.id = i.learner_id ${mine}
            where i.tenant_id = $1 and regexp_replace(lower(i.number), '[^a-z0-9]', '', 'g') like ${n} and not exists (select 1 from invoice_voids v where v.invoice_id = i.id)
            order by i.number desc limit ${LIMIT}`);
        if (invoices.length) groups.push({ type: 'invoice', items: invoices.map((r): Hit => ({ id: r.id, title: r.number, subtitle: r.learner, matched: 'Invoice number', to: '/fees' })) });
      }
    }
    return { q, groups };
  });
}
