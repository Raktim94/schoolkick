-- Academic years, terms, holidays and rollover. Historical attendance and invoices are never rewritten: a rollover creates new
-- classes and enrolments in the next year; the old year's rows stay exactly as they were and become read-only when archived.
create table academic_years (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null,
  starts_on date not null,
  ends_on date not null,
  status text not null default 'planning' check (status in ('planning','active','archived')),
  created_at timestamptz not null default now(),
  check (ends_on > starts_on),
  unique (tenant_id, name)
);
-- Several years may be planned at once (they may overlap); only one is active.
create unique index one_active_year on academic_years (tenant_id) where status = 'active';
create table terms (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  year_id uuid not null references academic_years(id),
  name text not null,
  starts_on date not null,
  ends_on date not null,
  check (ends_on >= starts_on),
  unique (year_id, name)
);
create table holidays (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  year_id uuid not null references academic_years(id),
  day date not null,
  name text not null,
  unique (year_id, day)
);
alter table classes add column year_id uuid references academic_years(id);
-- Record of each rollover; the key makes a retried commit return the first result instead of running twice.
create table rollovers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  from_year_id uuid not null references academic_years(id),
  to_year_id uuid not null references academic_years(id),
  idempotency_key text not null,
  summary jsonb not null,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, idempotency_key),
  unique (from_year_id, to_year_id)
);
do $$ declare t text; begin
  foreach t in array array['academic_years','terms','holidays','rollovers'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
grant select, insert, update on academic_years to campusos_app;
grant select, insert, delete on terms, holidays to campusos_app;
grant select, insert on rollovers to campusos_app;
grant update (year_id) on classes to campusos_app;
