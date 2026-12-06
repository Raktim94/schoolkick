-- Custom roles (#35) and campuses/departments (#36).
create table campuses (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), name text not null check (length(name) between 2 and 80), unique (tenant_id, name));
create table departments (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), campus_id uuid references campuses(id), name text not null check (length(name) between 2 and 80), unique (tenant_id, name));
create table custom_roles (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), name text not null check (length(name) between 2 and 60), description text,
  base_roles text[] not null check (cardinality(base_roles) between 1 and 5 and base_roles <@ array['owner','registrar','teacher','finance','guardian']), unique (tenant_id, name));
alter table users add column custom_role_id uuid references custom_roles(id);
alter table users add column campus_id uuid references campuses(id);
alter table users add column department_id uuid references departments(id);
-- New learners and classes are tagged with the campus of whoever creates them.
alter table learners add column campus_id uuid references campuses(id) default nullif(current_setting('app.campus_id', true), '')::uuid;
alter table classes add column campus_id uuid references campuses(id) default nullif(current_setting('app.campus_id', true), '')::uuid;
create table campus_transfers (id bigserial primary key, tenant_id uuid not null references tenants(id), learner_id uuid not null references learners(id), from_campus uuid references campuses(id), to_campus uuid not null references campuses(id),
  reason text, actor_id uuid not null references users(id), created_at timestamptz not null default now());
do $$ declare t text; begin
  foreach t in array array['campuses','departments','custom_roles','campus_transfers'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    execute format('grant select, insert, update, delete on %I to campusos_app', t);
  end loop;
  -- A campus-scoped administrator sees only their campus's learners and classes, everywhere those tables are read.
  foreach t in array array['learners','classes'] loop
    execute format('drop policy tenant_isolation on %I', t);
    execute format($p$create policy tenant_isolation on %I
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and (nullif(current_setting('app.campus_id', true), '') is null or campus_id = nullif(current_setting('app.campus_id', true), '')::uuid))
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and (nullif(current_setting('app.campus_id', true), '') is null or campus_id = nullif(current_setting('app.campus_id', true), '')::uuid))$p$, t);
  end loop;
end $$;
grant usage, select on sequence campus_transfers_id_seq to campusos_app;
grant update (roles, custom_role_id, campus_id, department_id) on users to campusos_app;
