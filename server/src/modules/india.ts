import { toCsv } from '../csv.ts';
import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, str, todayIn, uuid } from '../validate.ts';
import { keepHistory, refuseStale } from './history.ts';
import { ageOn } from './learnerportal.ts';

/**
 * India school identifiers (issue #77). Sources: apaar.education.gov.in FAQ (APAAR ID is a 12-digit code; PEN is mandatory before an APAAR ID is made;
 * parental consent is needed for a minor; the name must match Aadhaar). No official page stating the length of a PEN or a UDISE code could be read, so
 * those are only checked as digits, with a warning when they are not the commonly quoted 11. SchoolKick records these; it does not generate IDs or upload
 * anything, and the CSV is a working list, not an official upload format.
 */
export const APAAR_PURPOSE = 'APAAR ID';
const ADMIN = ['owner', 'registrar'] as const;
const digits = (v: unknown, field: string) => {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v).replace(/[\s-]/g, '');
  if (!/^\d{6,14}$/.test(s)) throw bad(`${field} must be digits only`);
  return s;
};
const lengthWarning = (v: string | null, name: string) => (v && v.length !== 11 ? [`${name} is usually quoted as 11 digits; this one has ${v.length}. Check it against the UDISE+ portal.`] : []);

const ROWS = `select l.id, l.name, l.external_id as "studentId", p.dob::text as dob, p.gender, p.pen, p.apaar_id as "apaarId",
    coalesce((select string_agg(c.name, '; ' order by c.name) from enrollments e join classes c on c.id = e.class_id where e.learner_id = l.id), '') as class,
    (select granted from consents s where s.learner_id = l.id and s.purpose = '${APAAR_PURPOSE}' order by s.id desc limit 1) as consent
  from learners l left join learner_profiles p on p.learner_id = l.id
  where l.tenant_id = $1 and not l.archived and ($2::uuid is null or exists (select 1 from enrollments e where e.learner_id = l.id and e.class_id = $2)) order by l.name limit 5000`;

async function rows(x: Ctx) {
  const classId = x.qs('classId') ? uuid(x.qs('classId'), 'classId') : null;
  const today = todayIn(x.p.timezone);
  return (await x.q.query(ROWS, [x.p.tenantId, classId])).rows.map((r) => {
    const minor = !r.dob || ageOn(r.dob, today) < 18;
    const consent: 'given' | 'refused' | 'not asked' = r.consent === true ? 'given' : r.consent === false ? 'refused' : 'not asked';
    const missing = [!r.dob && 'date of birth', !r.gender && 'gender', !r.pen && 'PEN', !r.apaarId && consent !== 'refused' && 'APAAR ID', minor && consent === 'not asked' && 'APAAR consent', !r.class && 'class'].filter(Boolean) as string[];
    return { ...r, consent, minor, missing };
  });
}

export function indiaModule(k: Kernel) {
  k.secure('put', '/compliance/india/school', ['owner'], 'Record the school UDISE code', async (x) => {
    const code = digits((await x.body()).udiseCode, 'udiseCode');
    await x.q.query('update tenants set udise_code = $2 where id = $1', [x.p.tenantId, code]);
    await x.audit('settings.udise', 'tenant', x.p.tenantId, { udiseCode: code });
    return { udiseCode: code, warnings: lengthWarning(code, 'A UDISE code') };
  });

  k.secure('get', '/compliance/india/report', [...ADMIN], 'Which students are missing identifiers, details or APAAR consent', async (x) => {
    const list = await rows(x);
    const count: Record<string, number> = {};
    for (const r of list) for (const m of r.missing) count[m] = (count[m] ?? 0) + 1;
    return {
      udiseCode: (await x.q.query('select udise_code from tenants where id = $1', [x.p.tenantId])).rows[0].udise_code,
      total: list.length, complete: list.filter((r) => !r.missing.length).length, missing: count,
      learners: list.map((r) => ({ id: r.id, name: r.name, studentId: r.studentId, class: r.class, pen: r.pen, apaarId: r.apaarId, consent: r.consent, missing: r.missing })),
    };
  });

  k.secure('get', '/compliance/india/export', [...ADMIN], 'CSV of identifiers to work from in the UDISE+ portal (not an official upload format)', async (x) => {
    const school = (await x.q.query('select udise_code from tenants where id = $1', [x.p.tenantId])).rows[0].udise_code ?? '';
    const list = await rows(x);
    // A refused or withdrawn consent removes the APAAR ID from what leaves the system.
    const csv = toCsv([['udise_code', 'pen', 'apaar_id', 'apaar_consent', 'student_name', 'date_of_birth', 'gender', 'class', 'school_student_id'],
      ...list.map((r) => [school, r.pen ?? '', r.consent === 'refused' ? '' : r.apaarId ?? '', r.consent, r.name, r.dob ?? '', r.gender ?? '', r.class, r.studentId ?? ''])]);
    await x.audit('compliance.india.export', 'tenant', x.p.tenantId, { rows: list.length });
    return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="india-student-identifiers.csv"' } });
  });

  const learner = async (x: Ctx) => {
    const id = uuid(x.param('id'), 'id');
    const l = (await x.q.query('select l.id, p.dob::text as dob, p.pen from learners l left join learner_profiles p on p.learner_id = l.id where l.id = $1 and l.tenant_id = $2 and (not l.archived or l.left_on is not null)', [id, x.p.tenantId])).rows[0];
    if (!l) throw new ApiError(404, 'not_found', 'Learner not found');
    return l as { id: string; dob: string | null; pen: string | null };
  };
  const consentOf = async (x: Ctx, id: string) => (await x.q.query('select granted, given_by as "givenBy" from consents where learner_id = $1 and purpose = $2 order by id desc limit 1', [id, APAAR_PURPOSE])).rows[0] as { granted: boolean; givenBy: string } | undefined;

  k.secure('get', '/learners/:id/india', [...ADMIN], 'PEN, APAAR ID and APAAR consent for one student', async (x) => {
    const l = await learner(x);
    const row = (await x.q.query('select apaar_id, updated_at::text as at from learner_profiles where learner_id = $1', [l.id])).rows[0];
    const c = await consentOf(x, l.id);
    return { pen: l.pen, apaarId: row?.apaar_id ?? null, updatedAt: (row?.at ?? null) as string | null, consent: c ? (c.granted ? 'given' : 'refused') : 'not asked', consentBy: c?.givenBy ?? null };
  });
  k.secure('post', '/learners/:id/apaar-consent', [...ADMIN], 'Record that a parent or guardian gave or refused (or withdrew) APAAR consent', async (x) => {
    const l = await learner(x), b = await x.body();
    if (typeof b.granted !== 'boolean') throw bad('granted must be true or false');
    await x.q.query('insert into consents (tenant_id, learner_id, purpose, granted, given_by, note, recorded_by) values ($1,$2,$3,$4,$5,$6,$7)',
      [x.p.tenantId, l.id, APAAR_PURPOSE, b.granted, str(b.givenBy, 'givenBy', 2, 120), b.note ? str(b.note, 'note', 1, 500) : null, x.p.userId]);
    await x.audit('consent.record', 'learner', l.id, { purpose: APAAR_PURPOSE, granted: b.granted });
    return { consent: b.granted ? 'given' : 'refused' };
  });
  k.secure('put', '/learners/:id/india', [...ADMIN], 'Set a student’s PEN and APAAR ID', async (x) => {
    const l = await learner(x), b = await x.body();
    const pen = digits(b.pen, 'pen');
    const apaar = b.apaarId ? String(b.apaarId).replace(/[\s-]/g, '') : null;
    if (apaar && !/^\d{12}$/.test(apaar)) throw bad('An APAAR ID has 12 digits');
    if (apaar && !pen) throw new ApiError(409, 'pen_required', 'Record the PEN first: an APAAR ID is made against a PEN');
    const c = await consentOf(x, l.id);
    const minor = !l.dob || ageOn(l.dob, todayIn(x.p.timezone)) < 18;
    if (apaar && (c?.granted === false || (minor && !c))) throw new ApiError(409, 'consent_required', 'Record the parent or guardian’s consent for APAAR before storing the ID');
    await refuseStale(x, 'learner_profiles', 'learner_id', l.id, b.expectedUpdatedAt);
    const save = await keepHistory(x, 'learner', l.id);
    try {
      await x.q.query(`insert into learner_profiles (learner_id, tenant_id, pen, apaar_id, updated_by) values ($1,$2,$3,$4,$5)
        on conflict (learner_id) do update set pen = $3, apaar_id = $4, updated_by = $5, updated_at = now()`, [l.id, x.p.tenantId, pen, apaar, x.p.userId]);
    } catch (e: any) { if (e.code === '23505') throw new ApiError(409, 'duplicate', 'Another student already has that PEN or APAAR ID'); throw e; }
    await save();
    await x.audit('learner.india', 'learner', l.id);
    return { pen, apaarId: apaar, warnings: lengthWarning(pen, 'A PEN') };
  });
}
