-- Notices for new school events and new parent-teacher messages (#43). The text never carries the event or message content.
alter table notifications drop constraint notifications_template_check;
alter table notifications add constraint notifications_template_check check (template in ('attendance_absent','attendance_corrected','fee_reminder','results_released','substitution','homework_assigned','announcement','transport_change','library_overdue','outpass','incident_notice','new_event','new_message'));
