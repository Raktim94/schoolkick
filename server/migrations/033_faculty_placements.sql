-- Faculty workload and department admin (#41); placements, alumni and external scholarships (#42).
create table section_hours (section_id uuid primary key references sections(id), tenant_id uuid not null references tenants(id), contact_hours numeric(4,1) not null check (contact_hours between 0 and 40));
create table workload_settings (tenant_id uuid primary key references tenants(id), max_hours numeric(4,1) not null check (max_hours between 1 and 80), max_supervisions int not null default 8 check (max_supervisions between 0 and 100));
create table supervisions (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), supervisor_id uuid not null references users(id), learner_id uuid not null references learners(id),
  kind text not null check (kind in ('project','thesis','internship')), title text not null check (length(title) between 3 and 200), started_on date not null, status text not null default 'active' check (status in ('active','completed','withdrawn')),
  created_by uuid not null references users(id), created_at timestamptz not null default now());
create table dept_events (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), department_id uuid references departments(id), title text not null check (length(title) between 2 and 150), on_day date not null, note text, created_by uuid not null references users(id));
create table meeting_minutes (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), department_id uuid references departments(id), title text not null check (length(title) between 2 and 150),
  held_on date not null, attendees text, minutes text not null check (length(minutes) between 3 and 8000), created_by uuid not null references users(id), created_at timestamptz not null default now());
create trigger meeting_minutes_immutable before update or delete on meeting_minutes for each row execute function forbid_mutation();

create table companies (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), name text not null check (length(name) between 2 and 120), sector text, contact text, unique (tenant_id, name));
create table drives (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), company_id uuid not null references companies(id), role_title text not null check (length(role_title) between 2 and 120),
  drive_on date not null, min_cgpa numeric(3,1) check (min_cgpa between 0 and 10), max_backlogs int check (max_backlogs >= 0), programme_id uuid references programmes(id), status text not null default 'open' check (status in ('open','closed')), created_by uuid not null references users(id));
create table placement_consents (id bigserial primary key, tenant_id uuid not null references tenants(id), learner_id uuid not null references learners(id), granted boolean not null, given_by text not null check (length(given_by) between 2 and 120), recorded_by uuid not null references users(id), created_at timestamptz not null default now());
create index on placement_consents (tenant_id, learner_id, id desc);
create trigger placement_consents_immutable before update or delete on placement_consents for each row execute function forbid_mutation();
create table drive_applications (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), drive_id uuid not null references drives(id), learner_id uuid not null references learners(id),
  status text not null default 'applied' check (status in ('applied','shortlisted','offered','rejected','joined')), offer_minor bigint check (offer_minor > 0), updated_at timestamptz not null default now(), unique (drive_id, learner_id));
create table alumni (learner_id uuid primary key references learners(id), tenant_id uuid not null references tenants(id), graduated_on date, employer text, role_title text, show_in_directory boolean not null default false, updated_at timestamptz not null default now());
create table external_scholarships (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), learner_id uuid not null references learners(id), provider text not null check (length(provider) between 2 and 120),
  amount_minor bigint not null check (amount_minor > 0), status text not null default 'pledged' check (status in ('pledged','received','disbursed')), disbursed_invoice_id uuid references invoices(id), created_by uuid not null references users(id), created_at timestamptz not null default now());
do $$ declare t text; begin
  foreach t in array array['section_hours','workload_settings','supervisions','dept_events','meeting_minutes','companies','drives','placement_consents','drive_applications','alumni','external_scholarships'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    execute format('grant select, insert, update, delete on %I to campusos_app', t);
  end loop;
  foreach t in array array['meeting_minutes','placement_consents'] loop execute format('revoke update, delete on %I from campusos_app', t); end loop;
end $$;
grant usage, select on sequence placement_consents_id_seq to campusos_app;
grant update (teacher_id) on sections to campusos_app;
