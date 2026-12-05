import { createKernel } from './kernel.ts';
import type { Db } from './db.ts';
import { mailerFromEnv } from './mail.ts';
import type { Mailer } from './mail.ts';
import { attendanceModule } from './modules/attendance.ts';
import { authModule } from './modules/auth.ts';
import { classesModule } from './modules/classes.ts';
import { feesModule } from './modules/fees.ts';
import type { PaymentsConfig } from './modules/fees.ts';
import { academicModule } from './modules/academic.ts';
import { notificationsModule } from './modules/notifications.ts';
import { marksModule } from './modules/marks.ts';
import { householdModule } from './modules/household.ts';
import { feePlansModule } from './modules/feeplans.ts';
import { timetableModule } from './modules/timetable.ts';
import { admissionsModule } from './modules/admissions.ts';
import { dashboardModule } from './modules/dashboard.ts';
import { exportModule } from './modules/export.ts';
import { examsModule } from './modules/exams.ts';
import { insightsModule } from './modules/insights.ts';
import { peopleModule } from './modules/people.ts';
import { opsModule } from './modules/ops.ts';
import { learner360Module } from './modules/learner360.ts';
import { staffModule } from './modules/staff.ts';
import { homeworkModule } from './modules/homework.ts';
import { announcementsModule } from './modules/announcements.ts';
import { gateModule } from './modules/gate.ts';
import { examScheduleModule } from './modules/examschedule.ts';
import { collegeModule } from './modules/college.ts';
import { reportsModule } from './modules/reports.ts';
import { learnerPortalModule } from './modules/learnerportal.ts';

/** Compose the API. Each module registers its own routes on the kernel. */
export function buildApp(db: Db, opts: { allowSignup?: boolean; log?: boolean; hstsMaxAge?: number; trustProxy?: boolean; requireStaffMfa?: boolean; mailer?: Mailer; siteUrl?: string; payments?: PaymentsConfig } = {}) {
  const mailer = opts.mailer ?? mailerFromEnv();
  const k = createKernel(db, { log: opts.log, hstsMaxAge: opts.hstsMaxAge, trustProxy: opts.trustProxy, requireStaffMfa: opts.requireStaffMfa });
  authModule(k, db, { allowSignup: opts.allowSignup !== false, mailer, siteUrl: opts.siteUrl ?? 'http://localhost:3847', requireStaffMfa: !!opts.requireStaffMfa });
  peopleModule(k);
  classesModule(k);
  attendanceModule(k);
  insightsModule(k);
  feesModule(k, db, opts.payments);
  examsModule(k);
  exportModule(k);
  opsModule(k);
  learner360Module(k);
  staffModule(k);
  homeworkModule(k);
  announcementsModule(k);
  gateModule(k);
  examScheduleModule(k);
  collegeModule(k);
  reportsModule(k);
  learnerPortalModule(k);
  academicModule(k);
  marksModule(k);
  householdModule(k);
  feePlansModule(k);
  timetableModule(k);
  admissionsModule(k);
  dashboardModule(k, mailer);
  notificationsModule(k, opts.siteUrl ?? 'http://localhost:3847');
  k.app.get('/healthz', (c) => c.json({ ok: true }));
  k.app.get('/readyz', async (c) => {
    try { await db.query('select 1'); return c.json({ ok: true }); } catch { return c.json({ ok: false }, 503); }
  });
  k.app.all('/api/*', (c) => c.json({ error: { code: 'not_found', message: 'No such endpoint' } }, 404));
  return Object.assign(k.app, { registry: k.routes, mailer });
}
