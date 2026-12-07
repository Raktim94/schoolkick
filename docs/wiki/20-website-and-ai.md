# 20. Connect a website or an AI assistant

SchoolKick has three ways in besides the app itself. All of them use an **API key** that an owner creates under *Website and AI* in the app. A key has *scopes*: it reaches only what its scopes name. Secrets are shown once, can be rotated or revoked, and every call is logged per key.

| Scope | What it allows |
|---|---|
| `people:read` | List classes, teachers and staff, parents with their student IDs |
| `people:write` | Add students, parents and classes; enrol students; link parents |
| `imports:write` | Upload a CSV (students, parents, classes, links, enrolments) |
| `attendance:read` | Attendance counts per class for a day |
| `auth:login` | Check a person's password (and two-step code) for your website |
| `sso:issue` | Sign a **teacher, parent or learner** in to the app from your own login |
| `learner-accounts:write` | Give students their own sign-in (see *Student sign-ins* below) |
| `enquiries:write`, `learners:read`, `admissions:read`, `invoices:read` | The original website scopes |
| `admin` | Everything an owner can do. For AI assistants and back-office scripts only |

Keys never go in browser code. Keep them on your web server.

## 1. Easy setup by CSV

*Set up* in the sidebar walks an administrator through five steps; each one is a CSV (or a few typed lines). The same files work in the **Import centre** and through the API. Every import is checked first: nothing is created if any row is wrong, and the check says in plain words what applying will do. An applied import can be undone while none of its records have been used.

| Kind | First row | Notes |
|---|---|---|
| `classes` | `name` | |
| `staff` | `name,email,role,employee_no,designation,classes` | Owner only. `classes` lists a teacher's classes, separated by `;` |
| `learners` | `name,external_id,class,guardian_name,guardian_email` | Missing classes and parent accounts are created. Several classes or parents in one cell, separated by `;` |
| `guardians` | `name,email,student_id` | |
| `links` | `student_id,guardian_email,guardian_name` | One row per student and parent. Existing links are left alone |
| `enrolments` | `student_id,class` | |
| `fees` | `external_id,kind,description,amount_minor,due_date` | Owner only |
| `learner_accounts` | `student_id,email,date_of_birth` | Student sign-ins, with the age and consent rule below |

Accounts created this way get a random password nobody knows. People choose their own from an invitation email (`?invite=1` on apply, or *Invite everyone* in *Set up*) or with *Forgot your password?*. Email needs `SMTP_URL`.

## 2. Website API

Base: `https://your-school.example/api/v1`. Send `Authorization: Bearer sk_...`. JSON in, JSON out. `/api/v1/openapi.json` describes every route, with request and response schemas for `/public/*`, the sign-in link and `/mcp`; a test checks the real replies against those schemas.

```
GET  /public/key                  which school this key belongs to, and its scopes
GET  /public/classes              people:read
GET  /public/staff                people:read
GET  /public/guardians            people:read
GET  /public/attendance?day=      attendance:read
POST /public/learners             people:write    {name, externalId, classes:[], guardians:[{email,name}]}  or  {rows:[...]}
POST /public/guardians            people:write    {name, email, studentIds:[]}
POST /public/classes              people:write    {name}
POST /public/links                people:write    {studentId, guardianEmail, guardianName}
POST /public/enrolments           people:write    {studentId, classes:[]}
POST /public/learner-accounts   learner-accounts:write   {studentId, email, dateOfBirth}  (see Student sign-ins)
POST /public/staff                admin           {name, email, role, classes:[]}
POST /public/imports?kind=        imports:write   body is the CSV
```

Add `?dryRun=1` to any write to check it without creating anything. Up to 500 rows per call; a bad row fails the whole call with `error.issues` listing every problem.

### Student sign-ins (and why some wait)

`learner_accounts` (CSV, `POST /public/learner-accounts`, or the MCP tool `add_student_sign_ins`) gives existing students their own sign-in. The consent rule is never skipped:

- A student **13 or older by the date of birth on record** gets the account at once, and is invited by email to choose a password.
- A student **under 13, or with no date of birth on record**, does not. The row is listed in `waiting`, and the school's linked parent sees a request on their own home screen (*Sign-in requests for your children*). **Allow** creates the account with that parent recorded as the consent and emails the student a link; **Decline** creates nothing. Staff see who is still waiting in the Import centre and can cancel a request. Only a parent linked to that student can approve.
- `date_of_birth` in the file only fills a **missing** date, the same thing staff can type on the student record (it is written to the audit log). A date that disagrees with the record is rejected, so a file cannot make a younger student look older.
- A student, their email or a waiting request that already exists is reported as a problem and nothing in the file is created.

Once a student has an account, your website can sign them in with `/public/auth/login` or `/public/sso/link` like anyone else.

### Teacher, student, parent and administrator login from your website

Your **server** (not the browser) calls SchoolKick:

```js
const r = await fetch(`${SCHOOLKICK}/api/v1/public/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
  body: JSON.stringify({ email, password /*, code: '123456' */ }),
});
const { user, appUrl } = await r.json();   // user.roles: teacher, guardian, learner, owner...
// Redirect the visitor to appUrl. It opens a page with a Continue button; pressing it signs them in once, and the link expires in 5 minutes.
```

- `auth:login` checks the real password (and the two-step code if the person uses one: you get `mfa_required` and send `code`). It works for every role, including administrators. It is rate limited per address and email.
- Already signed them in yourself? `POST /public/sso/link {email, next}` (scope `sso:issue`) returns the same one-time `appUrl`. For safety it refuses staff and administrator accounts unless the key also has the `admin` scope.
- Links are single use, last five minutes, and `next` can only be a path inside the app (no open redirects). Opening a link only shows a **Continue** page; the link is used up when the person presses it, so a mail scanner, link preview or browser prefetch that fetches the URL first does not spend it.
- People can also just open `https://your-school.example/app/` and sign in there.

### Ready-to-copy samples

Short, working samples live in [`docs/samples/`](../samples). They do the two jobs most school websites need: **sign a person in** (check the password, then send them to the one-time link) and **enrol a student with their class and parent** in one call. Each reports a bad row with its list of problems and creates nothing.

| Sample | File | What was tested |
|---|---|---|
| Node 18+ (no packages) | `docs/samples/node/schoolkick.mjs` | Run unchanged against the app by the test suite on every change |
| PHP 8 (curl) | `docs/samples/php/schoolkick.php` | Run against a live server by CI (`e2e/samples.mjs`) |
| WordPress | `docs/samples/wordpress/schoolkick-sso.php` | A `[schoolkick_login]` form and `schoolkick_wp_enrol_student()`. CI runs it against a live server with small stand-ins for WordPress's own functions; it has **not** been run inside a real WordPress site |

```js
import { signIn, enrolStudent } from './schoolkick.mjs';
const school = { base: 'https://your-school.example', key: process.env.SCHOOLKICK_KEY };
const login = await signIn(school, { email, password });           // { ok, user, appUrl } | { mfaRequired } | { ok: false, message }
const added = await enrolStudent(school, { name: 'Asha Rao', studentId: 'S-001', className: 'Class 6A', parentName: 'Meera Rao', parentEmail: 'meera@example.com' });
```

For WordPress, copy the plugin file to `wp-content/mu-plugins/`, add `SCHOOLKICK_URL` and `SCHOOLKICK_KEY` to `wp-config.php`, and put `[schoolkick_login]` on a page. The key needs the `auth:login` and `people:write` scopes and stays on the server.

## 3. AI assistants (MCP)

SchoolKick is an MCP server at `POST /mcp` (Streamable HTTP, JSON responses). Create an *assistant key* (scope `admin`) in *Website and AI* and add it to your assistant:

```
claude mcp add --transport http schoolkick https://your-school.example/mcp --header "Authorization: Bearer sk_..."
```

Other assistants take the same URL and header in their MCP settings. Assistants that can only start a local program can run `mcp/schoolkick-mcp.mjs` (no packages to install) with `SCHOOLKICK_URL` and `SCHOOLKICK_API_KEY` set.

Tools: `whoami`, `list_classes`, `list_students`, `list_teachers_and_staff`, `list_parents`, `attendance_summary`, `add_students`, `add_parents`, `add_teachers`, `add_classes`, `link_parents_to_students`, `enrol_students_in_classes`, `import_csv`, `add_student_sign_ins`, `sign_in_link`, and for everything else `find_api` (search the whole API by keyword) and `call_api` (GET/POST/PUT any signed-in route as the owner). A narrower key gives an assistant a narrower toolset: the tools are the same API calls, made with the same key.

**Narrower keys.** *Website and AI* offers three presets for an assistant key: *Read only*, *Manage people* and *Everything an owner can do*. An assistant is shown only the tools its key allows (the server still refuses anything else), and every tool carries a read-only or changes-data hint so a client can ask the person before running one. `call_api` never changes anything on its first call: it says what it would do, and runs only when called again with `confirm: true` after the person agreed.

**Resources and prompts.** Besides tools the server offers two read-only resources (`schoolkick://school`, a summary with counts, and `schoolkick://classes`) and two prompts: `onboard_school_from_spreadsheet` (maps a spreadsheet to the import kinds, dry run first, never guesses missing emails) and `weekly_attendance_digest`.

**What has been tried with real clients.** Claude Code connected over HTTP with a key, listed the tools and resources, and ran `whoami`, a dry-run `add_classes` and the real `add_classes` against a local server (2026-12-07). Claude Desktop and Cursor have **not** been tried. Prompts are served and covered by protocol tests but were not seen from a real client. There is no OAuth sign-in for remote clients yet: the key is pasted. Server-sent events are not offered (a `GET /mcp` answers 405, which clients accept).

An `admin` key acts as the owner who created it. It is recorded in the audit log, stops working if that owner is demoted or deactivated, and **cannot** create keys or change anyone's sign-in security: those stay with a person at a screen. Revoke the key to cut the assistant off.
