-- ID card scans at the gate or in class. A card is a static code, so a scan is logged (who scanned, which card, whether it marked attendance) and never trusted on its own.
create table id_card_scans (
  id bigserial primary key,
  tenant_id uuid not null references tenants(id),
  learner_id uuid not null references learners(id),
  serial int not null,
  day date not null,
  marked_present boolean not null,
  actor_id uuid not null references users(id),
  scanned_at timestamptz not null default now()
);
create index on id_card_scans (tenant_id, day);
alter table id_card_scans enable row level security;
create policy tenant_isolation on id_card_scans
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
create trigger id_card_scans_immutable before update or delete on id_card_scans for each row execute function forbid_mutation();
grant select, insert on id_card_scans to campusos_app;
grant usage, select on all sequences in schema public to campusos_app;
