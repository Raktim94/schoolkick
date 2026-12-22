-- Phone messages for families who do not use email or a smartphone (issue #81). One channel per person, recorded with how consent was given.
create table contact_channels (
  user_id uuid primary key references users(id) on delete cascade,
  tenant_id uuid not null references tenants(id),
  channel text not null check (channel in ('sms','whatsapp')),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  consent_note text not null,
  recorded_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table contact_channels enable row level security;
create policy tenant_isolation on contact_channels
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
grant select, insert, update, delete on contact_channels to campusos_app;
