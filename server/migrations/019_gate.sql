-- Gate: visitors, authorised pickup, early-leave requests, signed QR check-in with replay protection.
create table visitors (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null,
  phone text,
  purpose text not null,
  host_user_id uuid references users(id),
  badge_no text,
  in_at timestamptz not null default now(),
  out_at timestamptz,
  created_by uuid not null references users(id)
);
create index on visitors (tenant_id, in_at desc);
create table pickup_authorisations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  learner_id uuid not null references learners(id),
  person_name text not null,
  relationship text not null,
  phone text,
  user_id uuid references users(id),
  valid_from date not null default current_date,
  valid_to date,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_reason text
);
create index on pickup_authorisations (learner_id);
create table pickup_log (
  id bigserial primary key,
  tenant_id uuid not null references tenants(id),
  learner_id uuid not null references learners(id),
  authorisation_id uuid not null references pickup_authorisations(id),
  actor_id uuid not null references users(id),
  at timestamptz not null default now()
);
create table early_leave_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  learner_id uuid not null references learners(id),
  requested_by uuid not null references users(id),
  reason text not null,
  leave_on date not null,
  leave_at time not null,
  state text not null default 'requested' check (state in ('requested','approved','rejected')),
  decided_by uuid references users(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create table qr_keys (tenant_id uuid primary key references tenants(id), secret bytea not null);
create table qr_nonces (nonce text primary key, tenant_id uuid not null references tenants(id), learner_id uuid not null references learners(id), used_at timestamptz not null default now());
do $$ declare t text; begin
  foreach t in array array['visitors','pickup_authorisations','pickup_log','early_leave_requests','qr_keys','qr_nonces'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  end loop;
  execute 'create trigger pickup_log_immutable before update or delete on pickup_log for each row execute function forbid_mutation()';
end $$;
grant select, insert, update (out_at) on visitors to campusos_app;
grant select, insert, update (revoked_at, revoked_reason) on pickup_authorisations to campusos_app;
grant select, insert on pickup_log, qr_keys, qr_nonces to campusos_app;
grant select, insert, update (state, decided_by, decided_at) on early_leave_requests to campusos_app;
grant usage, select on all sequences in schema public to campusos_app;
