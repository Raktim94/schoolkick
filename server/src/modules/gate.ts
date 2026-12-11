import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, isoDay, str, todayIn, uuid } from '../validate.ts';

const STAFF = ['owner', 'registrar'] as const;
const QR_SECONDS = 120;
const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export function gateModule(k: Kernel) {
  const key = async (x: Ctx) => {
    await x.q.query('insert into qr_keys (tenant_id, secret) values ($1,$2) on conflict do nothing', [x.p.tenantId, randomBytes(32)]);
    return (await x.q.query('select secret from qr_keys where tenant_id = $1', [x.p.tenantId])).rows[0].secret as Buffer;
  };
  const learnerOk = async (x: Ctx, id: string) => {
    const l = (await x.q.query('select id, name from learners where id = $1 and tenant_id = $2 and not archived', [id, x.p.tenantId])).rows[0];
    if (!l) throw new ApiError(404, 'not_found', 'Learner not found');
    return l as { id: string; name: string };
  };

  // ---- visitors ----
  k.secure('post', '/gate/visitors', [...STAFF], 'Sign a visitor in (host and badge optional)', async (x) => {
    const b = await x.body();
    const r = await x.q.query('insert into visitors (tenant_id, name, phone, purpose, host_user_id, badge_no, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id',
      [x.p.tenantId, str(b.name, 'name', 2, 120), b.phone ? str(b.phone, 'phone', 5, 30) : null, str(b.purpose, 'purpose', 2, 200), b.hostUserId ? uuid(b.hostUserId, 'hostUserId') : null, b.badgeNo ? str(b.badgeNo, 'badgeNo', 1, 20) : null, x.p.userId]);
    await x.audit('visitor.in', 'visitor', r.rows[0].id);
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('post', '/gate/visitors/:id/out', [...STAFF], 'Sign a visitor out', async (x) => {
    const r = await x.q.query('update visitors set out_at = now() where id::text = $1 and tenant_id = $2 and out_at is null returning id', [x.param('id'), x.p.tenantId]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'No visitor currently signed in with that id');
    return { ok: true };
  });
  k.secure('get', '/gate/visitors', [...STAFF], 'Visitors (inside now, or a day’s log)', async (x) => ({
    visitors: (await x.q.query(
      `select v.id, v.name, v.phone, v.purpose, v.badge_no as "badgeNo", v.in_at as "inAt", v.out_at as "outAt", h.name as host from visitors v left join users h on h.id = v.host_user_id
        where v.tenant_id = $1 and (($2::text = '1' and v.out_at is null) or ($2::text is distinct from '1' and (v.in_at at time zone $3)::date = $4)) order by v.in_at desc limit 300`,
      [x.p.tenantId, x.qs('open') ?? null, x.p.timezone, isoDay(x.qs('day') ?? todayIn(x.p.timezone), 'day')])).rows,
  }));

  // ---- authorised pickup ----
  k.secure('post', '/learners/:id/pickup', [...STAFF], 'Authorise a person to collect a learner. A person restricted for this learner can never be authorised', async (x) => {
    const l = await learnerOk(x, uuid(x.param('id'), 'id')), b = await x.body(), name = str(b.personName, 'personName', 2, 120);
    const userId = b.userId ? uuid(b.userId, 'userId') : null;
    // Restricted people are blocked by account and by name, so typing the same person in as a "visitor" does not get round it.
    const blocked = (await x.q.query(
      `select u.name from guardianship_grants g join users u on u.id = g.user_id where g.learner_id = $1 and g.kind = 'restricted' and ($2::uuid = g.user_id or lower(u.name) = lower($3))`, [l.id, userId, name])).rows[0];
    if (blocked) throw new ApiError(409, 'restricted', 'This person is restricted for this learner and cannot be authorised for pickup.');
    const validTo = b.validTo ? isoDay(b.validTo, 'validTo') : null;
    const r = await x.q.query('insert into pickup_authorisations (tenant_id, learner_id, person_name, relationship, phone, user_id, valid_to, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id',
      [x.p.tenantId, l.id, name, str(b.relationship, 'relationship', 2, 60), b.phone ? str(b.phone, 'phone', 5, 30) : null, userId, validTo, x.p.userId]);
    await x.audit('pickup.authorise', 'learner', l.id, { authorisation: r.rows[0].id });
    return x.c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('post', '/pickup/:id/revoke', [...STAFF], 'Withdraw a pickup authorisation', async (x) => {
    const r = await x.q.query('update pickup_authorisations set revoked_at = now(), revoked_reason = $3 where id::text = $1 and tenant_id = $2 and revoked_at is null returning learner_id', [x.param('id'), x.p.tenantId, str((await x.body()).reason, 'reason', 3, 200)]);
    if (!r.rowCount) throw new ApiError(404, 'not_found', 'No active authorisation with that id');
    await x.audit('pickup.revoke', 'learner', r.rows[0].learner_id);
    return { ok: true };
  });
  const activePickup = (x: Ctx, learnerId: string) => x.q.query(
    `select id, person_name as "personName", relationship, phone, valid_to::text as "validTo" from pickup_authorisations
      where learner_id = $1 and tenant_id = $2 and revoked_at is null and valid_from <= $3 and (valid_to is null or valid_to >= $3) order by person_name`, [learnerId, x.p.tenantId, todayIn(x.p.timezone)]);
  k.secure('get', '/learners/:id/pickup', [...STAFF], 'Who may collect this learner today', async (x) => ({ authorised: (await activePickup(x, (await learnerOk(x, uuid(x.param('id'), 'id'))).id)).rows }));
  k.secure('post', '/gate/pickups', [...STAFF], 'Record a pickup at the gate (only authorised people)', async (x) => {
    const b = await x.body(), l = await learnerOk(x, uuid(b.learnerId, 'learnerId'));
    const a = (await activePickup(x, l.id)).rows.find((r: any) => r.id === b.authorisationId);
    if (!a) throw new ApiError(409, 'not_authorised', 'That person is not authorised to collect this learner today. Call a guardian.');
    await x.q.query('insert into pickup_log (tenant_id, learner_id, authorisation_id, actor_id) values ($1,$2,$3,$4)', [x.p.tenantId, l.id, a.id, x.p.userId]);
    await x.audit('pickup.release', 'learner', l.id, { to: a.personName });
    return { released: true, to: a.personName };
  });

  // ---- early leave: guardians ask, staff decide ----
  k.secure('post', '/guardian/early-leave', ['guardian'], 'Ask for a child to leave early', async ({ q, p, body, c }) => {
    const b = await body(), lid = uuid(b.learnerId, 'learnerId');
    if (!(await q.query('select 1 from guardianships where user_id = $1 and learner_id = $2', [p.userId, lid])).rowCount) throw new ApiError(404, 'not_found', 'Not found');
    const on = isoDay(b.leaveOn, 'leaveOn'); if (on < todayIn(p.timezone)) throw bad('leaveOn cannot be in the past');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.leaveAt))) throw bad('leaveAt must be HH:MM');
    const r = await q.query('insert into early_leave_requests (tenant_id, learner_id, requested_by, reason, leave_on, leave_at) values ($1,$2,$3,$4,$5,$6) returning id', [p.tenantId, lid, p.userId, str(b.reason, 'reason', 3, 200), on, b.leaveAt]);
    return c.json({ id: r.rows[0].id }, 201);
  });
  k.secure('get', '/gate/early-leave', [...STAFF], 'Early-leave requests', async (x) => ({
    requests: (await x.q.query(`select e.id, l.name as learner, u.name as "requestedBy", e.reason, e.leave_on::text as "leaveOn", to_char(e.leave_at, 'HH24:MI') as "leaveAt", e.state from early_leave_requests e join learners l on l.id = e.learner_id join users u on u.id = e.requested_by where e.tenant_id = $1 order by e.leave_on desc, e.created_at desc limit 200`, [x.p.tenantId])).rows,
  }));
  k.secure('post', '/gate/early-leave/:id/decide', [...STAFF], 'Approve or reject an early-leave request', async (x) => {
    const to = String((await x.body()).decision);
    if (to !== 'approved' && to !== 'rejected') throw bad('decision must be approved or rejected');
    const r = await x.q.query(`update early_leave_requests set state = $3, decided_by = $4, decided_at = now() where id::text = $1 and tenant_id = $2 and state = 'requested' returning id`, [x.param('id'), x.p.tenantId, to, x.p.userId]);
    if (!r.rowCount) throw new ApiError(409, 'bad_state', 'Already decided, or not found');
    await x.audit(`earlyleave.${to}`, 'early_leave', x.param('id'));
    return { state: to };
  });


  // ---- ID cards: a signed, revocable card code. It proves who the card was issued to; it never marks attendance. ----
  const cardSig = async (x: Ctx, payload: string) => b64(createHmac('sha256', await key(x)).update('idcard:' + payload).digest());
  k.secure('post', '/learners/:id/id-card', [...STAFF], 'Issue an ID card; any earlier card for the learner stops working', async (x) => {
    const l = await learnerOk(x, uuid(x.param('id'), 'id')), reason = (await x.body()).reason;
    await x.q.query('update id_cards set revoked_at = now(), revoked_reason = $2 where learner_id = $1 and revoked_at is null', [l.id, reason ? str(reason, 'reason', 1, 200) : 'replaced']);
    const serial = (await x.q.query('select coalesce(max(serial), 0)::int + 1 as n from id_cards where learner_id = $1', [l.id])).rows[0].n;
    await x.q.query('insert into id_cards (tenant_id, learner_id, serial, issued_by) values ($1,$2,$3,$4)', [x.p.tenantId, l.id, serial, x.p.userId]);
    const payload = b64(JSON.stringify({ c: l.id, s: serial }));
    const info = (await x.q.query(`select l.external_id as "studentId", t.name as institution, (select c.name from enrollments e join classes c on c.id = e.class_id where e.learner_id = l.id order by c.name limit 1) as class
        from learners l join tenants t on t.id = l.tenant_id where l.id = $1`, [l.id])).rows[0];
    await x.audit('idcard.issue', 'learner', l.id, { serial });
    return { name: l.name, serial, ...info, token: `${payload}.${await cardSig(x, payload)}` };
  });
  /** Reads and checks an ID card code. Throws unless it is genuine and current; archived learners are reported, not refused. */
  const readCard = async (x: Ctx, token: unknown) => {
    const [payload, sig] = String(token ?? '').split('.');
    if (!payload || !sig) throw bad('That is not an ID card code');
    const want = Buffer.from(await cardSig(x, payload)), got = Buffer.from(sig);
    if (got.length !== want.length || !timingSafeEqual(got, want)) throw new ApiError(400, 'invalid_code', 'This card was not issued by this school');
    let d: { c: string; s: number };
    try { d = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { throw bad('That is not an ID card code'); }
    const card = (await x.q.query(`select ic.revoked_at as "revokedAt", l.id as "learnerId", l.name, l.archived, (select c.name from enrollments e join classes c on c.id = e.class_id where e.learner_id = l.id order by c.name limit 1) as class
        from id_cards ic join learners l on l.id = ic.learner_id where ic.learner_id::text = $1 and ic.serial = $2 and ic.tenant_id = $3`, [String(d.c), Number(d.s), x.p.tenantId])).rows[0];
    if (!card) throw new ApiError(404, 'not_found', 'No such card');
    if (card.revokedAt) throw new ApiError(409, 'revoked', 'This card was replaced or withdrawn and no longer counts.');
    return { ...card, serial: Number(d.s) } as { learnerId: string; name: string; archived: boolean; class: string | null; serial: number };
  };
  k.secure('post', '/gate/verify-card', [...STAFF, 'teacher'], 'Check an ID card code: genuine, current and who it belongs to', async (x) => {
    const card = await readCard(x, (await x.body()).token);
    await x.audit('idcard.verify', 'learner', card.learnerId);
    return { valid: !card.archived, learner: card.name, class: card.class, serial: card.serial };
  });
  // Scanning a card can also take attendance. The card proves who the child is; the person scanning proves the child is standing there, so
  // this is staff-only and the code alone (a photo of it, a copy) can never mark anyone present from outside the school.
  k.secure('post', '/gate/scan-card', [...STAFF, 'teacher'], 'Scan an ID card: show who it is and, unless markAttendance is false, mark them present if not yet marked today', async (x) => {
    const b = await x.body();
    const card = await readCard(x, b.token);
    if (card.archived) throw new ApiError(409, 'left', `${card.name} has left the school, so this card no longer counts.`);
    const wantMark = b.markAttendance !== false;
    const day = todayIn(x.p.timezone);
    const cls = (await x.q.query('select e.class_id from enrollments e join classes c on c.id = e.class_id where e.learner_id = $1 order by c.name limit 1', [card.learnerId])).rows[0];
    const today = (await x.q.query('select status from attendance_events where learner_id = $1 and day = $2 order by id desc limit 1', [card.learnerId, day])).rows[0] as { status: string } | undefined;
    let marked = false;
    if (wantMark && cls && !today) {
      await x.q.query(`insert into attendance_events (tenant_id, class_id, learner_id, day, status, actor_id) values ($1,$2,$3,$4,'present',$5)`, [x.p.tenantId, cls.class_id, card.learnerId, day, x.p.userId]);
      marked = true;
    }
    await x.q.query('insert into id_card_scans (tenant_id, learner_id, serial, day, marked_present, actor_id) values ($1,$2,$3,$4,$5,$6)', [x.p.tenantId, card.learnerId, card.serial, day, marked, x.p.userId]);
    await x.audit('idcard.scan', 'learner', card.learnerId, { marked });
    return { learner: card.name, class: card.class, serial: card.serial, markedPresent: marked, alreadyToday: today?.status ?? null, noClass: !cls, attendanceTaken: wantMark };
  });

  // ---- QR check-in: signed, short-lived, single use ----
  // The family's own copy of the child's current card. A replaced card is never shown; the code is the same one staff can verify at the gate.
  k.secure('get', '/guardian/id-card/:learnerId', ['guardian'], 'My child’s current ID card', async (x) => {
    const lid = uuid(x.param('learnerId'), 'learnerId');
    if (!(await x.q.query('select 1 from guardianships where user_id = $1 and learner_id = $2', [x.p.userId, lid])).rowCount) throw new ApiError(404, 'not_found', 'Not found');
    const card = (await x.q.query('select serial, issued_at as "issuedAt" from id_cards where learner_id = $1 and revoked_at is null order by serial desc limit 1', [lid])).rows[0];
    if (!card) throw new ApiError(404, 'no_card', 'No ID card has been issued for this child yet. Ask the school office.');
    const info = (await x.q.query(`select l.name, l.external_id as "studentId", t.name as institution, (select c.name from enrollments e join classes c on c.id = e.class_id where e.learner_id = l.id order by c.name limit 1) as class
        from learners l join tenants t on t.id = l.tenant_id where l.id = $1`, [lid])).rows[0];
    const payload = b64(JSON.stringify({ c: lid, s: card.serial }));
    return { ...info, serial: card.serial, issuedAt: card.issuedAt, token: `${payload}.${await cardSig(x, payload)}` };
  });
  k.secure('get', '/guardian/qr/:learnerId', ['guardian'], 'A short-lived check-in code for my child', async (x) => {
    const lid = uuid(x.param('learnerId'), 'learnerId');
    if (!(await x.q.query('select 1 from guardianships where user_id = $1 and learner_id = $2', [x.p.userId, lid])).rowCount) throw new ApiError(404, 'not_found', 'Not found');
    const payload = b64(JSON.stringify({ l: lid, n: randomBytes(9).toString('base64url'), e: Math.floor(Date.now() / 1000) + QR_SECONDS }));
    const sig = b64(createHmac('sha256', await key(x)).update(payload).digest());
    return { token: `${payload}.${sig}`, expiresInSeconds: QR_SECONDS };
  });
  k.secure('post', '/gate/scan', [...STAFF, 'teacher'], 'Check a learner in from a QR code: marks present if not yet marked today', async (x) => {
    const [payload, sig] = String((await x.body()).token ?? '').split('.');
    if (!payload || !sig) throw bad('That is not a check-in code');
    const want = createHmac('sha256', await key(x)).update(payload).digest(), got = Buffer.from(sig, 'base64url');
    if (got.length !== want.length || !timingSafeEqual(got, want)) throw new ApiError(400, 'invalid_code', 'This code was not issued by this school');
    let d: { l: string; n: string; e: number };
    try { d = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { throw bad('That is not a check-in code'); }
    if (d.e < Date.now() / 1000) throw new ApiError(400, 'expired', 'This code has expired. Ask the family to refresh it.');
    const l = await learnerOk(x, d.l);
    const used = await x.q.query('insert into qr_nonces (nonce, tenant_id, learner_id) values ($1,$2,$3) on conflict do nothing returning nonce', [d.n, x.p.tenantId, l.id]);
    if (!used.rowCount) throw new ApiError(409, 'replayed', 'This code was already used.');
    const cls = (await x.q.query('select e.class_id from enrollments e join classes c on c.id = e.class_id where e.learner_id = $1 order by c.name limit 1', [l.id])).rows[0];
    const day = todayIn(x.p.timezone);
    let marked = false;
    if (cls && !(await x.q.query('select 1 from attendance_events where learner_id = $1 and day = $2', [l.id, day])).rowCount) {
      await x.q.query(`insert into attendance_events (tenant_id, class_id, learner_id, day, status, actor_id) values ($1,$2,$3,$4,'present',$5)`, [x.p.tenantId, cls.class_id, l.id, day, x.p.userId]);
      marked = true;
    }
    await x.audit('gate.scan', 'learner', l.id, { marked });
    return { learner: l.name, markedPresent: marked };
  });

  k.secure('get', '/gate/report', [...STAFF], 'A day at the gate: visitors, pickups, early leave, scans', async (x) => {
    const day = isoDay(x.qs('day') ?? todayIn(x.p.timezone), 'day');
    const n = async (sql: string) => (await x.q.query(sql, sql.includes('$3') ? [x.p.tenantId, day, x.p.timezone] : [x.p.tenantId, day])).rows[0].n as number;
    return { day,
      visitors: await n(`select count(*)::int n from visitors where tenant_id = $1 and (in_at at time zone $3)::date = $2`),
      stillInside: await n(`select count(*)::int n from visitors where tenant_id = $1 and out_at is null and (in_at at time zone $3)::date <= $2`),
      pickups: await n(`select count(*)::int n from pickup_log where tenant_id = $1 and (at at time zone $3)::date = $2`),
      earlyLeaveApproved: await n(`select count(*)::int n from early_leave_requests where tenant_id = $1 and leave_on = $2 and state = 'approved'`),
      scans: await n(`select count(*)::int n from qr_nonces where tenant_id = $1 and (used_at at time zone $3)::date = $2`),
      cardScans: await n(`select count(*)::int n from id_card_scans where tenant_id = $1 and day = $2`) };
  });
}
