import type { Db, Tx } from './db.ts';
import type { Mailer } from './mail.ts';
import type { Pusher } from './push.ts';
import type { Messenger } from './messenger.ts';

export type Template = 'attendance_missing' | 'attendance_absent' | 'attendance_corrected' | 'fee_reminder' | 'results_released' | 'substitution' | 'homework_assigned' | 'announcement' | 'transport_change' | 'library_overdue' | 'outpass' | 'incident_notice' | 'new_event' | 'new_message' | 'report_ready';
/** Wording is deliberately generic: no learner names, marks, amounts or dates, because email passes through third parties. */
export const TEMPLATES: Record<Template, { subject: string; body: string }> = {
  attendance_absent: { subject: 'Attendance notice', body: 'There is an attendance update for a child linked to your account.' },
  attendance_corrected: { subject: 'Attendance record updated', body: 'An attendance record for a child linked to your account was corrected.' },
  fee_reminder: { subject: 'Fee reminder', body: 'A fee invoice for a child linked to your account needs attention.' },
  results_released: { subject: 'New results available', body: 'New results are available for a child linked to your account.' },
  substitution: { subject: 'Timetable change', body: 'A timetable change affects one of your lessons.' },
  homework_assigned: { subject: 'New homework', body: 'New homework was set for a child linked to your account.' },
  announcement: { subject: 'New notice from the school', body: 'The school has published a new notice.' },
  transport_change: { subject: 'Transport update', body: 'The school bus timing for a child linked to your account has changed.' },
  outpass: { subject: 'Hostel outpass approved', body: 'A hostel outpass was approved for a child linked to your account.' },
  incident_notice: { subject: 'Message from the school', body: 'The school has recorded a matter concerning a child linked to your account. Please sign in or contact the office.' },
  new_event: { subject: 'New school event', body: 'The school has added an event that may concern your family.' },
  new_message: { subject: 'New message', body: 'You have a new message from a teacher or parent on SchoolKick.' },
  attendance_missing: { subject: 'Attendance not recorded yet', body: 'Attendance has not been recorded for one of your classes today. Open Attendance in SchoolKick to take it.' },
  report_ready: { subject: 'A scheduled report is ready', body: 'A report you scheduled is ready to run. It is not attached: sign in to view it.' },
  library_overdue: { subject: 'Library reminder', body: 'A library book for a child linked to your account is overdue.' },
};
export const render = (t: Template, institution: string, siteUrl: string) =>
  ({ subject: `${institution}: ${TEMPLATES[t].subject}`, text: `${TEMPLATES[t].body}\n\nSign in to see the details: ${siteUrl.replace(/\/$/, '')}/app/\n\nYou can turn these emails off under Security > Notifications.` });

/** Queue a notice for every guardian linked to the learner. Call inside the request's transaction so a rollback sends nothing. Repeats are ignored. */
export async function enqueueForGuardians(q: Tx, tenantId: string, learnerId: string, template: Template, dedupeKey: string) {
  return q.query(
    `insert into notifications (tenant_id, recipient_user_id, learner_id, template, dedupe_key)
     select $1, g.user_id, g.learner_id, $3, $4 from guardianships g join users u on u.id = g.user_id and u.active
      where g.tenant_id = $1 and g.learner_id = $2 on conflict do nothing`, [tenantId, learnerId, template, dedupeKey]);
}
export async function enqueueForUsers(q: Tx, tenantId: string, userIds: string[], template: Template, dedupeKey: string) {
  return q.query(
    `insert into notifications (tenant_id, recipient_user_id, template, dedupe_key)
     select $1, u.id, $3, $4 from users u where u.tenant_id = $1 and u.id = any($2) and u.active on conflict do nothing`, [tenantId, userIds, template, dedupeKey]);
}

const MAX_ATTEMPTS = 5;
const minutes = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h! * 60 + m!; };
const localMinutes = (tz: string, at: Date) => { const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at).split(':').map(Number); return p[0]! * 60 + p[1]!; };

/** Deliver due notifications. Safe to run from several processes (rows are locked), and a crash mid-send is retried, not lost. */
export async function deliverDue(db: Db, mailer: Mailer, siteUrl: string, now = new Date(), batch = 25, pusher?: Pusher, messenger?: Messenger): Promise<{ sent: number; failed: number; skipped: number; deferred: number }> {
  const out = { sent: 0, failed: 0, skipped: 0, deferred: 0 };
  const c = await db.connect();
  try {
    await c.query('begin');
    const due = (await c.query(
      `select n.id, n.attempts, n.template, n.learner_id, n.recipient_user_id, u.email, u.active, t.name as institution, t.timezone, p.email_enabled, p.quiet_start::text as qs, p.quiet_end::text as qe, ch.channel, ch.phone,
              (n.learner_id is null or exists (select 1 from guardianships g where g.user_id = n.recipient_user_id and g.learner_id = n.learner_id)) as "linked"
         from notifications n join users u on u.id = n.recipient_user_id join tenants t on t.id = n.tenant_id left join notification_prefs p on p.user_id = n.recipient_user_id left join contact_channels ch on ch.user_id = n.recipient_user_id
        where n.status = 'pending' and n.next_attempt_at <= $1 order by n.created_at limit $2 for update of n skip locked`, [now, batch])).rows;
    for (const n of due) {
      const skip = (why: string) => { out.skipped++; return c.query(`update notifications set status = 'skipped', skipped_reason = $2 where id = $1`, [n.id, why]); };
      if (!n.active) { await skip('account inactive'); continue; }
      const subs = pusher?.configured && (n.attempts === 0 || n.email_enabled === false) ? (await c.query('select id, endpoint, p256dh, auth from push_subscriptions where user_id = $1', [n.recipient_user_id])).rows : [];
      const byPhone = !!(messenger?.configured && n.phone);
      if (n.email_enabled === false && !subs.length && !byPhone) { await skip('recipient turned email off'); continue; }
      // Guardian access may have changed since the event: never send to someone no longer linked to the learner.
      if (!n.linked) { await skip('no longer linked to the learner'); continue; }
      if (n.qs && n.qe) {
        const cur = localMinutes(n.timezone, now), s = minutes(n.qs), e = minutes(n.qe);
        const quiet = s <= e ? cur >= s && cur < e : cur >= s || cur < e;
        if (quiet) { const wait = ((e - cur + 1440) % 1440) || 1; out.deferred++; await c.query('update notifications set next_attempt_at = $2 where id = $1', [n.id, new Date(now.getTime() + wait * 60_000)]); continue; }
      }
      try {
        const m = render(n.template, n.institution, siteUrl);
        // Push is best effort: a dead browser must never block or repeat the email.
        let pushed = 0, dead = 0;
        for (const sub of subs) {
          try {
            const r = await pusher!.send(sub, { title: m.subject, body: TEMPLATES[n.template as Template].body, url: '/app/' });
            if (r.gone) { dead++; await c.query('delete from push_subscriptions where id = $1', [sub.id]); } else pushed++;
          } catch { /* try again next time through the email path only */ }
        }
        // SMS / WhatsApp: sent once. When it is the only way to reach the person, a failure is retried like a failed email.
        const emailing = n.email_enabled !== false && mailer.configured;
        if (byPhone && (n.attempts === 0 || !emailing)) {
          try { await messenger!.send(n.channel, n.phone, `${n.institution}: ${TEMPLATES[n.template as Template].body}`); pushed++; }
          catch (e) { if (!emailing) throw e; }
        }
        if (n.email_enabled === false) { if (!pushed && !byPhone && dead === subs.length) { await skip('email is off and the browser was unsubscribed'); continue; } if (!pushed) throw new Error('push failed'); }
        else if (!mailer.configured) { if (!pushed) throw new Error('email is not configured'); }
        else await mailer.send(n.email, m.subject, m.text);
        out.sent++; await c.query(`update notifications set status = 'sent', sent_at = $2, attempts = attempts + 1, last_error = null where id = $1`, [n.id, now]);
      } catch (e) {
        out.failed++;
        const attempts = n.attempts + 1, dead = attempts >= MAX_ATTEMPTS;
        await c.query(`update notifications set attempts = $2, status = $3, last_error = $4, next_attempt_at = $5 where id = $1`,
          [n.id, attempts, dead ? 'dead' : 'pending', String((e as Error).message).slice(0, 200), new Date(now.getTime() + 2 ** attempts * 60_000)]); // 2, 4, 8, 16 minutes then dead-letter
      }
    }
    await c.query('commit');
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
  return out;
}
