-- Previous values of a learner or staff profile (issue #85). Kept here, not in the audit log, so that erasing a person also erases their history.
create table profile_history (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references tenants(id),
  subject_kind text not null check (subject_kind in ('learner','staff')),
  subject_id uuid not null,
  previous jsonb not null,
  changed_by uuid not null references users(id),
  changed_at timestamptz not null default now()
);
create index on profile_history (tenant_id, subject_kind, subject_id, id desc);
alter table profile_history enable row level security;
create policy tenant_isolation on profile_history
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
grant select, insert, delete on profile_history to campusos_app;
