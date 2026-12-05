-- Staff records, leave, staff attendance (append-only) and duty rosters.
create table staff_profiles (
  user_id uuid primary key references users(id),
  tenant_id uuid not null references tenants(id),
  employee_no text,
  designation text,
  department text,
  phone text,
  joined_on date,
  updated_at timestamptz not null default now()
);
create unique index on staff_profiles (tenant_id, employee_no) where employee_no is not null;
create table leave_types (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null,
  annual_days numeric(5,1) not null check (annual_days >= 0),
  unique (tenant_id, name)
);
create table leave_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  user_id uuid not null references users(id),
  type_id uuid not null references leave_types(id),
  from_day date not null,
  to_day date not null,
  days numeric(5,1) not null check (days > 0),
  reason text not null,
  state text not null default 'requested' check (state in ('requested','approved','rejected','cancelled')),
  decided_by uuid references users(id),
  decision_note text,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (to_day >= from_day)
);
create index on leave_requests (tenant_id, user_id, state);
create table staff_attendance (
  id bigserial primary key,
  tenant_id uuid not null references tenants(id),
  user_id uuid not null references users(id),
  day date not null,
  status text not null check (status in ('present','absent','leave','half_day')),
  actor_id uuid not null references users(id),
  created_at timestamptz not null default now()
);
create index on staff_attendance (tenant_id, day, user_id, id desc);
create table duty_rosters (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  user_id uuid not null references users(id),
  day date not null,
  starts_at time not null,
  ends_at time not null,
  duty text not null,
  created_by uuid not null references users(id),
  check (ends_at > starts_at),
  unique (tenant_id, user_id, day, starts_at)
);
do $$ declare t text; begin
  foreach t in array array['staff_profiles','leave_types','leave_requests','staff_attendance','duty_rosters'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  end loop;
  execute 'create trigger staff_attendance_immutable before update or delete on staff_attendance for each row execute function forbid_mutation()';
end $$;
grant select, insert, update on staff_profiles to campusos_app;
grant select, insert on leave_types, staff_attendance to campusos_app;
grant select, insert, update (state, decided_by, decision_note, decided_at) on leave_requests to campusos_app;
grant select, insert, delete on duty_rosters to campusos_app;
grant usage, select on all sequences in schema public to campusos_app;
