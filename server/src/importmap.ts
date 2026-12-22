/**
 * Read spreadsheets exported by other systems (issue #79): skip title rows above the header, recognise common column names, accept a mapping the
 * person chose, and turn day-first dates and formatted money into what the importer expects. No export file from Tally or a named ERP was available
 * to test against, so these are general rules for such files, not a certified integration.
 */
const norm = (h: string) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

const STUDENT_ID = ['student_id', 'admission_no', 'admission_number', 'adm_no', 'gr_no', 'scholar_no', 'sr_no_admission', 'enrolment_no', 'enrollment_no', 'roll_no', 'student_code'];
const CLASS = ['class', 'class_section', 'class_name', 'standard', 'std', 'grade', 'class_and_section'];
const PARENT_NAME = ['guardian_name', 'parent_name', 'father_name', 'father_s_name', 'fathers_name', 'mother_name', 'mother_s_name'];
const PARENT_EMAIL = ['guardian_email', 'parent_email', 'father_email', 'email_id', 'mother_email'];
const PERSON = ['name', 'full_name'];
const ALIASES: Record<string, Record<string, string[]>> = {
  learners: { name: [...PERSON, 'student_name', 'name_of_student', 'pupil_name'], external_id: ['external_id', ...STUDENT_ID], class: CLASS, guardian_name: PARENT_NAME, guardian_email: PARENT_EMAIL },
  guardians: { name: [...PERSON, ...PARENT_NAME], email: ['email', ...PARENT_EMAIL], student_id: STUDENT_ID },
  staff: { name: [...PERSON, 'staff_name', 'employee_name', 'teacher_name'], email: ['email', 'email_id', 'official_email'], role: ['role', 'type'], employee_no: ['employee_no', 'emp_no', 'employee_code', 'emp_code', 'staff_id'], designation: ['designation', 'post'], classes: ['classes', 'classes_taught'] },
  classes: { name: ['name', ...CLASS] },
  fees: { external_id: ['external_id', ...STUDENT_ID], kind: ['kind', 'fee_type', 'fee_head', 'head'], description: ['description', 'particulars', 'narration', 'remarks'], amount_minor: ['amount_minor'], amount: ['amount', 'closing_balance', 'pending_amount', 'balance', 'outstanding', 'due_amount'], due_date: ['due_date', 'due_on', 'date'] },
  links: { student_id: STUDENT_ID, guardian_email: PARENT_EMAIL, guardian_name: PARENT_NAME },
  enrolments: { student_id: STUDENT_ID, class: CLASS },
  learner_accounts: { student_id: STUDENT_ID, email: ['email', 'student_email', 'email_id'], date_of_birth: ['date_of_birth', 'dob', 'birth_date'] },
};
/** Fields a person can point a column at, per kind of import. */
export const fieldsOf = (kind: string) => Object.keys(ALIASES[kind]!);

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** 31/03/2027, 31-03-2027, 31.03.27 and 31-Mar-27 become 2027-03-31. Day comes first. Anything else is left for the validator to report. */
export function isoDate(v: string): string {
  const m = /^(\d{1,2})[-/. ]([A-Za-z]{3}|\d{1,2})[A-Za-z]*[-/. ](\d{2}|\d{4})$/.exec(v.trim());
  if (!m) return v.trim();
  const month = /^\d+$/.test(m[2]!) ? Number(m[2]) : MONTHS.indexOf(m[2]!.toLowerCase()) + 1;
  const year = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const iso = `${year}-${String(month).padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return !Number.isNaN(Date.parse(iso)) && new Date(iso).toISOString().startsWith(iso) ? iso : v.trim();
}
/** "₹ 5,000.50 Dr" → 500050 (minor units). A credit balance stays negative so it is reported, never imported as money owed. */
export function minorUnits(v: string, decimals = 2): string {
  const m = /^[^\d-]*(-?[\d,]+(?:\.\d+)?)\s*(dr|cr)?\.?$/i.exec(v.trim());
  if (!m) return v.trim();
  const n = Math.round(Number(m[1]!.replace(/,/g, '')) * 10 ** decimals);
  return String(m[2]?.toLowerCase() === 'cr' ? -Math.abs(n) : n);
}

export type Mapped = { grid: string[][]; offset: number; used: Record<string, string>; headers: string[] };
/** Returns the grid with canonical headers first, how many rows were skipped above the header, and which source column fed which field. */
export function mapGrid(kind: string, input: string[][], chosen: Record<string, string> = {}, decimals = 2): Mapped {
  const aliases = ALIASES[kind]!;
  const known = new Set([...Object.values(aliases).flat(), ...Object.values(chosen).map(norm)]);
  const score = (r: string[]) => r.filter((c) => known.has(norm(c))).length;
  // Title rows ("ABC School", "Outstanding as on …") come before the header in many exports: take the best of the first ten rows.
  let offset = 0;
  for (let i = 1; i < Math.min(input.length, 10); i++) if (score(input[i]!) > score(input[offset]!) && score(input[i]!) >= 2) offset = i;
  const headers = (input[offset] ?? []).map((h) => h.trim());
  const at = new Map<string, number>(), taken = new Set<number>();
  const claim = (field: string, i: number) => { if (i >= 0 && !taken.has(i) && !at.has(field)) { at.set(field, i); taken.add(i); } };
  for (const [field, source] of Object.entries(chosen)) if (field in aliases && source) claim(field, headers.findIndex((h) => norm(h) === norm(source)));
  for (const [field, names] of Object.entries(aliases)) for (const n of names) claim(field, headers.findIndex((h) => norm(h) === n));
  const fields = [...at.keys()];
  const money = kind === 'fees' && !at.has('amount_minor') && at.has('amount');
  const out = [money ? [...fields, 'amount_minor'] : fields];
  for (const r of input.slice(offset + 1)) {
    const row = fields.map((f) => { const v = (r[at.get(f)!] ?? '').trim(); return f === 'due_date' || f === 'date_of_birth' ? isoDate(v) : v; });
    if (money) row.push(minorUnits(r[at.get('amount')!] ?? '', decimals));
    out.push(row);
  }
  return { grid: out, offset, headers, used: Object.fromEntries(fields.map((f) => [f, headers[at.get(f)!]!])) };
}
