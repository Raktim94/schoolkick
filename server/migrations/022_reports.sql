-- Saved reports: a name plus an allow-listed report kind and its parameters. Nothing here stores SQL.
create table saved_reports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null,
  kind text not null check (kind in ('defaulters','attendance','enrolment')),
  params jsonb not null default '{}',
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, name)
);
alter table saved_reports enable row level security;
create policy tenant_isolation on saved_reports
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
grant select, insert, delete on saved_reports to campusos_app;
