-- Fee structures with instalments, approved concessions and idempotent issuance. Issued invoices are never rewritten:
-- a changed plan is a new version, and a concession only affects invoices issued after it is approved.
create table fee_structures (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null,
  version int not null,
  year_id uuid references academic_years(id),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  kind text not null check (kind in ('admission','tuition','transport','other')),
  instalments jsonb not null,          -- [{ "label": "Term 1", "amountMinor": 500000, "dueDate": "2026-06-01" }, ...]
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, name, version)
);
create table fee_concessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  learner_id uuid not null references learners(id),
  kind text not null check (kind in ('scholarship','waiver')),
  percent_bp int check (percent_bp between 1 and 10000),      -- basis points: 2500 = 25%
  amount_minor bigint check (amount_minor > 0),               -- or a fixed total spread over the instalments
  effective_from date not null,
  effective_to date,
  reason text not null,
  requested_by uuid not null references users(id),
  approved_by uuid references users(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  check ((percent_bp is null) <> (amount_minor is null)),
  check (effective_to is null or effective_to >= effective_from)
);
-- One row per (structure, learner, instalment): the unique key is what makes issuing twice, or resuming after an interruption, safe.
create table fee_issuances (
  structure_id uuid not null references fee_structures(id),
  learner_id uuid not null references learners(id),
  idx int not null,
  tenant_id uuid not null references tenants(id),
  invoice_id uuid references invoices(id),           -- null when a concession waived the whole instalment
  list_minor bigint not null,
  concession_minor bigint not null default 0,
  concession_id uuid references fee_concessions(id),
  created_at timestamptz not null default now(),
  primary key (structure_id, learner_id, idx)
);
do $$ declare t text; begin
  foreach t in array array['fee_structures','fee_concessions','fee_issuances'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  end loop;
  execute 'create trigger fee_structures_immutable before update or delete on fee_structures for each row execute function forbid_mutation()';
  execute 'create trigger fee_issuances_immutable before update or delete on fee_issuances for each row execute function forbid_mutation()';
end $$;
grant select, insert on fee_structures, fee_issuances to campusos_app;
grant select, insert, update (approved_by, approved_at) on fee_concessions to campusos_app;
