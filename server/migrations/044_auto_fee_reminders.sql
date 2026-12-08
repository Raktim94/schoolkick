-- Owner opt-in: send overdue-fee reminders to linked guardians once a day, after 08:00 school time.
alter table tenants add column if not exists auto_fee_reminders boolean not null default false;
alter table tenants add column if not exists fee_reminders_sent_on date;
grant update (auto_fee_reminders, fee_reminders_sent_on) on tenants to campusos_app;
