-- Student sign-ins from CSV and the API. A learner who is 13 or older (by the recorded date of birth) gets the account directly;
-- everyone else waits for a linked parent to consent from their own screen. The age and consent rule is never skipped.
alter table import_batches drop constraint import_batches_kind_check;
alter table import_batches add constraint import_batches_kind_check check (kind in ('learners','guardians','staff','classes','fees','links','enrolments','learner_accounts'));
alter table import_items drop constraint import_items_entity_check;
alter table import_items add constraint import_items_entity_check check (entity in ('learners','users','classes','invoices','guardianships','enrollments','class_teachers','learner_accounts','learner_account_requests'));
alter table api_keys drop constraint api_keys_scopes_check;
alter table api_keys add constraint api_keys_scopes_check check (scopes <@ array[
  'enquiries:write','learners:read','admissions:read','invoices:read',
  'people:read','people:write','imports:write','attendance:read','auth:login','sso:issue','learner-accounts:write','admin']);
grant delete on learner_accounts to campusos_app;

create table learner_account_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  learner_id uuid not null references learners(id),
  email text not null,
  status text not null default 'pending' check (status in ('pending','approved','declined')),
  requested_by uuid not null references users(id),
  requested_at timestamptz not null default now(),
  decided_by uuid references users(id),
  decided_at timestamptz,
  user_id uuid references users(id)
);
-- one open request per learner, so a repeated upload does not pile up requests
create unique index learner_account_requests_open on learner_account_requests (learner_id) where status = 'pending';
create index on learner_account_requests (tenant_id, status);
alter table learner_account_requests enable row level security;
create policy tenant_isolation on learner_account_requests
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
grant select, insert, update, delete on learner_account_requests to campusos_app;
