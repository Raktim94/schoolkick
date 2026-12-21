-- Next-step cards: which suggestions a person has already dismissed or followed, so a card is never shown twice for the same state.
-- The key is the state id plus the active academic year (so a recurring state, such as "marks submitted", can come back next year).
create table next_step_dismissals (
  tenant_id uuid not null references tenants(id),
  user_id uuid not null references users(id),
  step_key text not null check (length(step_key) between 1 and 120),
  dismissed_at timestamptz not null default now(),
  primary key (tenant_id, user_id, step_key)
);
alter table next_step_dismissals enable row level security;
create policy tenant_isolation on next_step_dismissals
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
grant select, insert on next_step_dismissals to campusos_app;
