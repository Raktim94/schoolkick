-- Competency-based progress card (issue #78), modelled on the structure of the PARAKH Holistic Progress Card. One card per learner per period.
create table progress_cards (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  learner_id uuid not null references learners(id),
  period text not null check (length(period) between 1 and 60),
  stage text not null check (stage in ('foundational','preparatory','middle','secondary')),
  content jsonb not null,
  published_at timestamptz,
  updated_by uuid not null references users(id),
  updated_at timestamptz not null default now(),
  unique (tenant_id, learner_id, period)
);
alter table progress_cards enable row level security;
create policy tenant_isolation on progress_cards
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
grant select, insert, update, delete on progress_cards to campusos_app;
