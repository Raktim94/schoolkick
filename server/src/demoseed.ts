import type { buildApp } from './app.ts';
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from './demo.ts';

type App = ReturnType<typeof buildApp>;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * 864e5).toISOString().slice(0, 10);

/**
 * Fill an empty install with one fictional US school (USD, Central time) so the public demo has something to look at
 * and the website screenshots can be retaken. Goes through the same public API as the app, so it exercises it too.
 * Does nothing unless there is no school yet.
 */
export async function seedDemo(app: App, hasSchool: () => Promise<boolean>): Promise<boolean> {
  if (await hasSchool()) return false;
  let seq = 0;
  const jar = () => {
    let cookie = '';
    return async (method: string, path: string, body?: unknown, soft = false): Promise<any> => {
      const headers: Record<string, string> = { 'x-requested-with': 'schoolkick', host: 'localhost', 'x-forwarded-for': `10.77.${(seq >> 8) & 255}.${seq++ & 255}` };
      if (cookie) headers.cookie = cookie;
      if (body !== undefined) headers['content-type'] = 'application/json';
      const r = await app.request(`http://localhost/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]!;
      const data = await r.json().catch(() => null);
      if (!r.ok) { if (soft) return null; throw new Error(`demo seed: ${method} ${path} -> ${r.status} ${JSON.stringify(data)}`); }
      return data;
    };
  };
  const [own, tea, fin, par] = DEMO_ACCOUNTS;
  const owner = jar(), finance = jar();
  await owner('POST', '/tenants', { institution: 'Maple Grove Academy (demo data)', name: own.name, email: own.email, password: DEMO_PASSWORD, timezone: 'America/Chicago', currency: 'USD' });
  for (const [a, role] of [[tea, 'teacher'], [fin, 'finance'], [par, 'guardian']] as const) await owner('POST', '/users', { email: a.email, name: a.name, password: DEMO_PASSWORD, roles: [role] });
  await finance('POST', '/auth/login', { email: fin.email, password: DEMO_PASSWORD });
  const users = (await owner('GET', '/users')).users as { id: string; email: string }[];

  // School year: August to early June, first term running now.
  const now = new Date(), y = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const yr = await owner('POST', '/academic/years', { name: `${y}-${String(y + 1).slice(2)}`, startsOn: `${y}-08-17`, endsOn: `${y + 1}-06-04` });
  await owner('POST', `/academic/years/${yr.id}/terms`, { name: 'Fall semester', startsOn: `${y}-08-17`, endsOn: `${y + 1}-01-22` }, true);
  await owner('POST', `/academic/years/${yr.id}/status`, { status: 'active' }, true);
  const a6 = await owner('POST', '/classes', { name: 'Grade 6A' }), b6 = await owner('POST', '/classes', { name: 'Grade 6B' });
  for (const c of [a6, b6]) await owner('POST', `/classes/${c.id}/year`, { yearId: yr.id }, true);
  await owner('POST', `/classes/${a6.id}/teachers`, { userId: users.find((u) => u.email === tea.email)!.id });

  const namesA = ['Olivia Carter', 'Liam Johnson', 'Emma Rodriguez', 'Noah Kim', 'Ava Patel', 'Mason Brooks', 'Sophia Nguyen', 'Ethan Williams', 'Isabella Garcia', 'Lucas Thompson', 'Mia Robinson', 'Jackson Lee'];
  const namesB = ['Harper Davis', 'Elijah Martinez', 'Amelia Clark', 'Logan Walker', 'Evelyn Hall', 'Henry Young', 'Charlotte King', 'Owen Scott'];
  const kidsA: string[] = [], kidsB: string[] = [];
  for (const [i, n] of namesA.entries()) { const l = await owner('POST', '/learners', { name: n, externalId: `MG-6A-${100 + i}` }); await owner('POST', `/classes/${a6.id}/enrollments`, { learnerId: l.id }); kidsA.push(l.id); }
  for (const [i, n] of namesB.entries()) { const l = await owner('POST', '/learners', { name: n, externalId: `MG-6B-${200 + i}` }); await owner('POST', `/classes/${b6.id}/enrollments`, { learnerId: l.id }); kidsB.push(l.id); }
  await owner('POST', `/learners/${kidsA[0]}/guardians`, { email: par.email });

  // A month of attendance with a believable pattern (weekdays only).
  const pick = (s: number) => { const v = (s * 7919) % 100; return v < 84 ? 'present' : v < 91 ? 'late' : v < 97 ? 'absent' : 'excused'; };
  let s = 3;
  for (let back = 28; back >= 1; back--) {
    const d = iso(-back), dow = new Date(d + 'T00:00:00Z').getUTCDay(); if (dow === 0 || dow === 6) continue;
    for (const c of [a6, b6]) {
      const roster = (await owner('GET', `/classes/${c.id}/attendance?day=${d}`, undefined, true))?.roster as { learnerId: string }[] | undefined;
      if (roster) await owner('PUT', `/classes/${c.id}/attendance`, { day: d, marks: roster.map((r) => ({ learnerId: r.learnerId, status: pick(s++) })) }, true);
    }
  }

  // Fees in dollars: tuition for the whole of 6A, some paid by check, ACH or cash, some overdue, a few extras for the first family.
  const money = finance;
  const invoices: { id: string; learner: string }[] = [];
  for (const [i, l] of kidsA.entries()) {
    const inv = await money('POST', '/fees/invoices', { learnerId: l, description: 'Fall semester tuition', kind: 'tuition', amountMinor: 245000, dueDate: i < 4 ? iso(-20) : iso(12 + i) });
    invoices.push({ id: inv.id, learner: l });
  }
  const methods = [['cheque', 'Check #1042'], ['bank_transfer', 'ACH trace 0932114'], ['cash', 'Front office, slip 18'], ['cheque', 'Check #2210'], ['bank_transfer', 'ACH trace 0932877']] as const;
  for (const [i, [method, ref]] of methods.entries()) await money('POST', `/fees/invoices/${invoices[i + 4]!.id}/payments/manual`, { method, reference: ref, amountMinor: 245000 }, true);
  await money('POST', `/fees/invoices/${invoices[2]!.id}/payments/manual`, { method: 'cheque', reference: 'Check #3318 (first half)', amountMinor: 120000 }, true);
  await money('POST', '/fees/invoices', { learnerId: kidsA[0], description: 'Science Center field trip', kind: 'other', amountMinor: 3500, dueDate: iso(9) });
  await money('POST', '/fees/invoices', { learnerId: kidsA[0], description: 'Lunch plan, spring', kind: 'other', amountMinor: 18000, dueDate: iso(25) });
  await owner('POST', '/exams', { name: 'Spring state-readiness practice test', subjects: ['Math', 'Reading'], feeBaseMinor: 1500, feePerSubjectMinor: 1000, opensOn: iso(-2), closesOn: iso(20), examDate: iso(40) }, true);

  // Marks: two released tests on a 100-point scale with letter grades.
  const math = await owner('POST', '/subjects', { name: 'Math' }), sci = await owner('POST', '/subjects', { name: 'Science' });
  const scheme = await owner('POST', '/grading-schemes', { name: 'Letter grades', bands: [{ grade: 'A', min: 90 }, { grade: 'B', min: 80 }, { grade: 'C', min: 70 }, { grade: 'D', min: 60 }, { grade: 'F', min: 0 }] });
  const scores = [94, 81, 88, 72, 91, 66, 97, 78, 85, 59, 90, 83];
  for (const [subj, nm] of [[math, 'Unit 3 test: ratios'], [sci, 'Unit 3 test: ecosystems']] as const) {
    const a = await owner('POST', '/assessments', { classId: a6.id, subjectId: subj.id, schemeId: scheme.id, name: nm, maxMarks: 100, weight: 100 });
    await owner('PUT', `/assessments/${a.id}/marks`, { entries: kidsA.map((id, i) => ({ learnerId: id, status: 'scored', score: Math.min(100, scores[i]! + (subj === sci ? (i % 3) * 2 - 2 : 0)) })) });
    for (const step of ['submit', 'approve', 'release']) await owner('POST', `/assessments/${a.id}/${step}`, {}, true);
  }

  // Bus routes, books, events.
  const route = await owner('POST', '/transport/routes', { name: 'Route 12 · Lakeview', morningTime: '07:05', eveningTime: '15:35' });
  await owner('POST', '/transport/routes', { name: 'Route 7 · Oak Street', morningTime: '07:20', eveningTime: '15:50' });
  const stops: string[] = [];
  for (const [i, [n, t]] of [['Lakeview & 5th', '07:05'], ['Maple Park entrance', '07:13'], ['Oak Street library', '07:21']].entries()) stops.push((await owner('POST', '/transport/stops', { routeId: route.id, name: n, seq: i + 1, pickupTime: t })).id);
  const bus = await owner('POST', '/transport/vehicles', { regNo: 'Bus 12 · TX 4821', capacity: 40, routeId: route.id }, true);
  if (bus) {
    await owner('POST', '/transport/vehicle-documents', { vehicleId: bus.id, kind: 'insurance', expiresOn: iso(18) }, true);
    await owner('POST', '/transport/vehicle-documents', { vehicleId: bus.id, kind: 'fitness', expiresOn: iso(210) }, true);
    await owner('POST', '/transport/drivers', { name: 'Marcus Bell', phone: '2145550142', licenceNo: 'CDL-DEMO-0042', licenceExpiresOn: iso(400), vehicleId: bus.id }, true);
  }
  for (const [i, id] of kidsA.slice(0, 5).entries()) await owner('POST', '/transport/assignments', { routeId: route.id, stopId: stops[i % 3], learnerId: id }, true);
  for (const [title, author, codes] of [['Charlotte’s Web', 'E. B. White', ['LB-1001', 'LB-1002']], ['Hatchet', 'Gary Paulsen', ['LB-1003']], ['Wonder', 'R. J. Palacio', ['LB-1004', 'LB-1005']], ['Holes', 'Louis Sachar', ['LB-1006']]] as const)
    await owner('POST', '/library/books', { title, author, barcodes: codes }, true);
  for (const [code, kid] of [['LB-1001', kidsA[0]], ['LB-1003', kidsA[2]], ['LB-1004', kidsA[4]]] as const) await owner('POST', '/library/issue', { barcode: code, learnerId: kid }, true);
  for (const [title, d, loc, det] of [['Fall harvest festival', iso(12), 'Main field', 'Games and food trucks from 4:00. Families welcome.'], ['Parent-teacher conferences, Grade 6', iso(20), 'Classrooms', 'Fifteen-minute slots; ask the homeroom teacher to book one.'], ['Science fair', iso(35), 'Gymnasium', 'Projects from every grade, judged by visiting teachers.']] as const)
    await owner('POST', '/events', { title, startsOn: d, location: loc, details: det, audience: { kind: 'all' } }, true);
  return true;
}
