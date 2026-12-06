-- Data rights (#57): retention rules, audited erase runs, consent register, deletion requests.
create table retention_rules (
  tenant_id uuid not null references tenants(id),
  data_type text not null check (data_type in ('notifications','visitors','financial')),
  keep_days int not null check (keep_days between 30 and 36500),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, data_type)
);
create table erase_runs (                              -- append-only record of every dry run and real run
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  dry_run boolean not null,
  counts jsonb not null,
  actor_id uuid not null references users(id),
  created_at timestamptz not null default now()
);
create table consents (                                -- append-only: withdrawing consent is a new row
  id bigserial primary key,
  tenant_id uuid not null references tenants(id),
  learner_id uuid not null references learners(id),
  purpose text not null check (length(purpose) between 2 and 100),
  granted boolean not null,
  given_by text not null check (length(given_by) between 2 and 120),
  note text,
  recorded_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
create index on consents (tenant_id, learner_id, purpose, id desc);
create table deletion_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  learner_id uuid not null references learners(id),
  requested_by text not null check (length(requested_by) between 2 and 120),
  reason text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by uuid references users(id),
  decided_at timestamptz,
  decision_note text,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
create index on deletion_requests (tenant_id, status);
do $$ declare t text; begin
  foreach t in array array['retention_rules','erase_runs','consents','deletion_requests'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  end loop;
  foreach t in array array['erase_runs','consents'] loop
    execute format('create trigger %I before update or delete on %I for each row execute function forbid_mutation()', t || '_immutable', t);
  end loop;
end $$;
grant select, insert, update on retention_rules to campusos_app;
grant select, insert on erase_runs, consents to campusos_app;
grant usage, select on sequence consents_id_seq to campusos_app;
grant select, insert, update (status, decided_by, decided_at, decision_note) on deletion_requests to campusos_app;
grant delete on notifications, visitors to campusos_app;
