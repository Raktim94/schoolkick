-- Admissions pipeline. State changes are recorded as append-only events. Documents are a CHECKLIST only (received, verified, rejected):
-- no files or identity numbers are stored until the operator has approved the purpose and retention of collecting them.
create table admission_programs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null,
  year_id uuid references academic_years(id),
  capacity int not null check (capacity >= 0),
  retention_days int not null default 180 check (retention_days between 30 and 3650),
  created_at timestamptz not null default now(),
  unique (tenant_id, name)
);
create table admission_requirements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  program_id uuid not null references admission_programs(id),
  name text not null,
  required boolean not null default true,
  unique (program_id, name)
);
create table applications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  program_id uuid not null references admission_programs(id),
  child_name text,
  child_dob date,
  guardian_name text,
  guardian_email text,
  guardian_phone text,
  state text not null default 'enquiry' check (state in ('enquiry','applied','review','offered','waitlisted','accepted','declined','withdrawn','enrolled')),
  waitlisted_at timestamptz,
  dedupe_key text not null,
  learner_id uuid references learners(id),     -- set once, by the conversion
  retain_until date,                           -- set when the application closes; personal fields are erased after it
  erased_at timestamptz,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One live application per child and guardian per programme: a double submit cannot create two.
create unique index one_live_application on applications (tenant_id, program_id, dedupe_key) where state not in ('declined','withdrawn');
create table application_events (
  id bigserial primary key,
  tenant_id uuid not null references tenants(id),
  application_id uuid not null references applications(id),
  kind text not null check (kind in ('state','document','contact','note','convert')),
  from_state text, to_state text, note text,
  actor_id uuid not null references users(id),
  created_at timestamptz not null default now()
);
create table application_documents (
  application_id uuid not null references applications(id),
  requirement_id uuid not null references admission_requirements(id),
  tenant_id uuid not null references tenants(id),
  status text not null check (status in ('received','verified','rejected')),
  note text,
  updated_by uuid not null references users(id),
  updated_at timestamptz not null default now(),
  primary key (application_id, requirement_id)
);
do $$ declare t text; begin
  foreach t in array array['admission_programs','admission_requirements','applications','application_events','application_documents'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  end loop;
  execute 'create trigger application_events_immutable before update or delete on application_events for each row execute function forbid_mutation()';
end $$;
grant select, insert on admission_programs, admission_requirements, application_events to campusos_app;
grant select, insert, update on applications, application_documents to campusos_app;
grant usage, select on all sequences in schema public to campusos_app;
