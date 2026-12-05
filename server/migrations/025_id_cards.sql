-- Learner ID cards: each card has a serial; issuing a new one (lost card) revokes the old, so a scan of an old card is refused.
create table id_cards (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  learner_id uuid not null references learners(id),
  serial int not null,
  issued_by uuid not null references users(id),
  issued_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_reason text,
  unique (learner_id, serial)
);
create unique index id_cards_one_active on id_cards (learner_id) where revoked_at is null;
alter table id_cards enable row level security;
create policy tenant_isolation on id_cards
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
grant select, insert, update (revoked_at, revoked_reason) on id_cards to campusos_app;
