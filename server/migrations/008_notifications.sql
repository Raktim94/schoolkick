-- Transactional outbox: a notification row is written in the same transaction as the change that caused it (rolled back together),
-- then delivered by a worker with retries. Payloads hold ids and a template name only, never learner details.
create table notification_prefs (
  user_id uuid primary key references users(id),
  tenant_id uuid not null references tenants(id),
  email_enabled boolean not null default true,
  quiet_start time,           -- school-local; both null = no quiet hours
  quiet_end time
);
create table notifications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  recipient_user_id uuid not null references users(id),
  learner_id uuid references learners(id),
  template text not null check (template in ('attendance_absent','attendance_corrected','fee_reminder','results_released','substitution')),
  dedupe_key text not null,
  status text not null default 'pending' check (status in ('pending','sent','dead','skipped')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  skipped_reason text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (tenant_id, recipient_user_id, dedupe_key)
);
create index on notifications (status, next_attempt_at);
do $$ declare t text; begin
  foreach t in array array['notification_prefs','notifications'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
grant select, insert, update on notification_prefs to campusos_app;
grant select, insert on notifications to campusos_app;
