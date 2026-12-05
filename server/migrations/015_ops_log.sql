-- Backup and restore-drill log: what happened, when, how long. Append-only; the owner records runs (by hand or from the backup scripts).
create table ops_runs (
  id bigserial primary key,
  tenant_id uuid not null references tenants(id),
  kind text not null check (kind in ('backup','restore_drill','export')),
  outcome text not null check (outcome in ('ok','failed')),
  duration_seconds int check (duration_seconds >= 0),
  note text,
  actor_id uuid not null references users(id),
  created_at timestamptz not null default now()
);
create index on ops_runs (tenant_id, kind, id desc);
alter table ops_runs enable row level security;
create policy tenant_isolation on ops_runs
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
create trigger ops_runs_immutable before update or delete on ops_runs for each row execute function forbid_mutation();
grant select, insert on ops_runs to campusos_app;
grant usage, select on all sequences in schema public to campusos_app;
