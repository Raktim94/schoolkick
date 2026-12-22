-- Everyday corrections (docs/ux-audit-2027.md): a learner who leaves, and fixing or removing things entered by mistake.
alter table learners add column left_on date;
alter table learners add column left_reason text check (left_reason is null or length(left_reason) between 1 and 300);

grant update (title, details, link, due_on) on homework to campusos_app;
grant delete on homework to campusos_app;
grant delete on homework_status to campusos_app;       -- only together with the homework it belongs to
grant update (title, body, audience, publish_at) on announcements to campusos_app;
grant delete on announcements to campusos_app;         -- the route removes drafts only
grant update on school_events to campusos_app;
grant delete on terms to campusos_app;
grant update (name) on assessments to campusos_app;
grant delete on assessments to campusos_app;           -- the route removes only assessments with no marks

alter table recycle_items drop constraint recycle_items_kind_check;
alter table recycle_items add constraint recycle_items_kind_check check (kind in ('event','saved_report','exam_session','grade_scale','enrollments','homework','announcement'));
