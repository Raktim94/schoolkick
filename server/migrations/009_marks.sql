-- Marks and report cards. Scores are append-only entries; report cards are immutable, versioned snapshots (reissue = new version, old one withdrawn).
create table grading_schemes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null,
  version int not null,
  bands jsonb not null,            -- [{ "min": 90, "grade": "A+" }, ...] percentage thresholds, highest first
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, name, version)
);
create table subjects (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null,
  unique (tenant_id, name)
);
create table assessments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  class_id uuid not null references classes(id),
  subject_id uuid not null references subjects(id),
  term_id uuid references terms(id),
  scheme_id uuid not null references grading_schemes(id),
  name text not null,
  max_marks numeric(8,2) not null check (max_marks > 0),
  weight numeric(6,2) not null check (weight > 0 and weight <= 100),
  state text not null default 'draft' check (state in ('draft','submitted','approved','released')),
  created_by uuid not null references users(id),
  submitted_by uuid references users(id), approved_by uuid references users(id), released_by uuid references users(id),
  released_at timestamptz,
  created_at timestamptz not null default now()
);
create table mark_entries (
  id bigserial primary key,
  tenant_id uuid not null references tenants(id),
  assessment_id uuid not null references assessments(id),
  learner_id uuid not null references learners(id),
  status text not null check (status in ('scored','absent','exempt','missing')),
  score numeric(8,2) check ((status = 'scored') = (score is not null) and (score is null or score >= 0)),
  reason text,
  after_release boolean not null default false,
  actor_id uuid not null references users(id),
  created_at timestamptz not null default now()
);
create index on mark_entries (assessment_id, learner_id, id desc);
create table report_cards (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  learner_id uuid not null references learners(id),
  year_id uuid not null references academic_years(id),
  term_id uuid references terms(id),
  version int not null,
  data jsonb not null,
  issued_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (learner_id, year_id, term_id, version)
);
create table report_card_withdrawals (
  report_card_id uuid primary key references report_cards(id),
  tenant_id uuid not null references tenants(id),
  reason text not null,
  actor_id uuid not null references users(id),
  created_at timestamptz not null default now()
);
do $$ declare t text; begin
  foreach t in array array['grading_schemes','subjects','assessments','mark_entries','report_cards','report_card_withdrawals'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  end loop;
  foreach t in array array['grading_schemes','mark_entries','report_cards','report_card_withdrawals'] loop
    execute format('create trigger %I before update or delete on %I for each row execute function forbid_mutation()', t || '_immutable', t);
  end loop;
end $$;
grant select, insert on grading_schemes, subjects, mark_entries, report_cards, report_card_withdrawals to campusos_app;
grant select, insert, update on assessments to campusos_app;
grant usage, select on all sequences in schema public to campusos_app;
