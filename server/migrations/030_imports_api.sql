-- Import centre (#55): batches with preview, apply and rollback; and public API keys, webhooks, enquiries (#56).
create table import_batches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  kind text not null check (kind in ('learners','guardians','staff','classes','fees')),
  status text not null default 'previewed' check (status in ('previewed','applied','rolled_back')),
  row_count int not null,
  issues jsonb not null default '[]',
  payload jsonb not null,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  applied_at timestamptz,
  rolled_back_at timestamptz
);
create table import_items (
  batch_id uuid not null references import_batches(id),
  tenant_id uuid not null references tenants(id),
  seq int not null,
  entity text not null check (entity in ('learners','users','classes','invoices','guardianships')),
  entity_id uuid,
  link_user uuid,
  primary key (batch_id, seq)
);

create table api_keys (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null check (length(name) between 2 and 80),
  prefix text not null,
  secret_hash text not null unique,
  scopes text[] not null check (scopes <@ array['enquiries:write','learners:read','admissions:read','invoices:read']),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  last_used_at timestamptz,
  use_count bigint not null default 0
);
create table api_key_log (id bigserial primary key, tenant_id uuid not null references tenants(id), key_id uuid not null references api_keys(id), method text not null, path text not null, status int not null, at timestamptz not null default now());
create table enquiries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null, email text, phone text, learner_name text, interest text, message text,
  source text not null default 'form', status text not null default 'new' check (status in ('new','contacted','closed')),
  created_at timestamptz not null default now()
);
create table webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  url text not null check (url ~ '^https://'),
  secret text not null,
  events text[] not null check (events <@ array['enquiry.created','admission.updated','payment.settled']),
  active boolean not null default true,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
create table webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  endpoint_id uuid not null references webhook_endpoints(id),
  event text not null,
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending','delivered','dead')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now()
);
create index on webhook_deliveries (status, next_attempt_at);
create index on enquiries (tenant_id, created_at desc);
create table enquiry_form_settings (tenant_id uuid primary key references tenants(id), public_token text not null unique, enabled boolean not null default true);

do $$ declare t text; begin
  foreach t in array array['import_batches','import_items','api_keys','api_key_log','enquiries','webhook_endpoints','webhook_deliveries','enquiry_form_settings'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    execute format('grant select, insert, update on %I to campusos_app', t);
  end loop;
end $$;
grant delete on import_items to campusos_app;
grant usage, select on sequence api_key_log_id_seq to campusos_app;
-- Rolling back an untouched import removes exactly the rows it created; foreign keys stop it if anything now refers to them.
grant delete on learners, guardianships, classes, users, staff_profiles to campusos_app;
