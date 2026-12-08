-- Owner opt-in: remind class teachers, once a school day after 10:00, when a class has no attendance recorded yet.
alter table tenants add column if not exists auto_attendance_nudge boolean not null default false;
alter table tenants add column if not exists attendance_nudge_sent_on date;
grant update (auto_attendance_nudge, attendance_nudge_sent_on) on tenants to campusos_app;
-- Teacher reminder about a class with no attendance yet.
alter table notifications drop constraint notifications_template_check;
alter table notifications add constraint notifications_template_check check (template in ('attendance_absent','attendance_corrected','fee_reminder','results_released','substitution','homework_assigned','announcement','transport_change','library_overdue','outpass','incident_notice','new_event','new_message','report_ready','attendance_missing'));
