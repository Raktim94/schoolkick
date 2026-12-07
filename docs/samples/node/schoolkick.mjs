// Website samples for Node 18+ (no packages). Run these on YOUR server, never in the browser: they carry the API key.
//   import { signIn, enrolStudent } from './schoolkick.mjs';
//   const school = { base: 'https://your-school.example', key: process.env.SCHOOLKICK_KEY };
//
// Needs a key with the scopes: auth:login (sign-in), people:write (enrolment). Make one under Website and AI in the app.

const call = async (school, path, body, fetchImpl = fetch) => {
  const res = await fetchImpl(`${school.base.replace(/\/$/, '')}/api/v1${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${school.key}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
};

/**
 * Check a teacher, parent or student password and get the one-time link into the app.
 * Redirect the visitor to `appUrl`: it opens a page with a Continue button, and pressing it signs them in once (the link lasts 5 minutes).
 * If the person uses two-step sign-in the first reply is { mfaRequired: true }: ask for the 6-digit code and call again with `code`.
 */
export async function signIn(school, { email, password, code, next }, fetchImpl) {
  const { status, data } = await call(school, '/public/auth/login', { email, password, code, next }, fetchImpl);
  if (status === 200) return { ok: true, user: data.user, appUrl: data.appUrl };
  if (status === 401 && data?.error?.code === 'mfa_required') return { ok: false, mfaRequired: true };
  if (status === 401) return { ok: false, message: data?.error?.message ?? 'Email or password is incorrect' };
  throw new Error(`SchoolKick answered ${status}: ${data?.error?.message ?? 'no details'}`);
}

/** Your site already signed the person in and just wants to hand them over (teachers, parents and students only). */
export async function handOver(school, { email, next }, fetchImpl) {
  const { status, data } = await call(school, '/public/sso/link', { email, next }, fetchImpl);
  if (status !== 200) throw new Error(`SchoolKick answered ${status}: ${data?.error?.message ?? 'no details'}`);
  return data.appUrl;
}

/**
 * Enrol a student with their class and parent in one call. Missing classes and parent accounts are created, and nothing is
 * created at all if the row has a problem (the problems come back in `issues`). Pass dryRun: true to only check.
 */
export async function enrolStudent(school, { name, studentId, className, parentName, parentEmail, dryRun = false }, fetchImpl) {
  const { status, data } = await call(school, `/public/learners${dryRun ? '?dryRun=1' : ''}`, {
    name, externalId: studentId, classes: [className], guardians: parentEmail ? [{ email: parentEmail, name: parentName }] : [],
  }, fetchImpl);
  if (status === 201) return { ok: true, dryRun: data.dryRun ?? false, created: data.created ?? 0, newAccounts: data.newAccounts ?? [] };
  if (status === 400 && data?.error?.code === 'invalid_rows') return { ok: false, issues: data.error.issues };
  throw new Error(`SchoolKick answered ${status}: ${data?.error?.message ?? 'no details'}`);
}

// Command line: SCHOOLKICK_URL=... SCHOOLKICK_KEY=... node schoolkick.mjs enrol "Asha Rao" S-001 "Class 6A" "Meera Rao" meera@example.com
if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file:').href && process.argv[2] === 'enrol') {
  const [, , , name, studentId, className, parentName, parentEmail] = process.argv;
  console.log(await enrolStudent({ base: process.env.SCHOOLKICK_URL, key: process.env.SCHOOLKICK_KEY }, { name, studentId, className, parentName, parentEmail }));
}
