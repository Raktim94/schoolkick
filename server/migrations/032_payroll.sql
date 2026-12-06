-- Payroll preparation (#34). The product ships no tax or labour rules: the school enters them as versioned rule sets.
create table pay_rule_sets (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), version int not null, label text not null check (length(label) between 2 and 100),
  notes text, created_by uuid not null references users(id), created_at timestamptz not null default now(), unique (tenant_id, version));
create table pay_rule_items (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), rule_set_id uuid not null references pay_rule_sets(id), name text not null check (length(name) between 1 and 80),
  kind text not null check (kind in ('earning','deduction')), calc text not null check (calc in ('fixed','percent_of_basic')), value bigint not null check (value >= 0));
create table salary_structures (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), user_id uuid not null references users(id), basic_minor bigint not null check (basic_minor > 0),
  rule_set_id uuid references pay_rule_sets(id), effective_from date not null, bank_account text, items jsonb not null default '[]', created_by uuid not null references users(id), created_at timestamptz not null default now());
create index on salary_structures (tenant_id, user_id, effective_from desc);
create table payroll_runs (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  working_days numeric(4,1) not null check (working_days between 1 and 31), status text not null default 'draft' check (status in ('draft','locked')), created_by uuid not null references users(id), created_at timestamptz not null default now(),
  locked_by uuid references users(id), locked_at timestamptz, unique (tenant_id, month));
create table payslips (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), run_id uuid not null references payroll_runs(id), user_id uuid not null references users(id),
  rule_version int, lop_days numeric(4,1) not null default 0, lines jsonb not null, gross_minor bigint not null, deductions_minor bigint not null, net_minor bigint not null, bank_account text, unique (run_id, user_id));
create table pay_adjustments (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), user_id uuid not null references users(id), apply_month text not null check (apply_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  name text not null check (length(name) between 2 and 100), amount_minor bigint not null check (amount_minor <> 0), reason text not null, created_by uuid not null references users(id), created_at timestamptz not null default now());
create function payroll_locked_guard() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'payroll_runs' then
    if old.status = 'locked' then raise exception 'A locked payroll run cannot change; add an adjustment to a later month'; end if;
    return new;
  end if;
  if exists (select 1 from payroll_runs r where r.id = coalesce(old.run_id, new.run_id) and r.status = 'locked') then raise exception 'A locked payroll run cannot change; add an adjustment to a later month'; end if;
  return coalesce(new, old);
end $$;
create trigger payroll_runs_locked before update or delete on payroll_runs for each row execute function payroll_locked_guard();
create trigger payslips_locked before update or delete on payslips for each row execute function payroll_locked_guard();
create trigger pay_rule_sets_immutable before update or delete on pay_rule_sets for each row execute function forbid_mutation();
create trigger pay_rule_items_immutable before update or delete on pay_rule_items for each row execute function forbid_mutation();
create trigger pay_adjustments_immutable before update or delete on pay_adjustments for each row execute function forbid_mutation();
create trigger salary_structures_immutable before update or delete on salary_structures for each row execute function forbid_mutation();
do $$ declare t text; begin
  foreach t in array array['pay_rule_sets','pay_rule_items','salary_structures','payroll_runs','payslips','pay_adjustments'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
grant select, insert on pay_rule_sets, pay_rule_items, salary_structures, pay_adjustments to campusos_app;
grant select, insert, update, delete on payslips to campusos_app;
grant select, insert, update, delete on payroll_runs to campusos_app;
