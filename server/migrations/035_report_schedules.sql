-- Scheduled report reminders (#52). A schedule only sends a notice that the report is ready; the data stays behind sign-in.
alter table saved_reports add column schedule text check (schedule in ('weekly','monthly'));
alter table saved_reports add column last_notified_on date;
grant update (schedule, last_notified_on) on saved_reports to campusos_app;
alter table notifications drop constraint notifications_template_check;
alter table notifications add constraint notifications_template_check check (template in ('attendance_absent','attendance_corrected','fee_reminder','results_released','substitution','homework_assigned','announcement','transport_change','library_overdue','outpass','incident_notice','new_event','new_message','report_ready'));
