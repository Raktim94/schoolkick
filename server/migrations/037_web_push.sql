-- Web push subscriptions (#54). One row per browser a person chose to enable; the push text is the same generic wording as email.
create table push_subscriptions (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), user_id uuid not null references users(id) on delete cascade,
  endpoint text not null check (endpoint ~ '^https://' and length(endpoint) <= 1000), p256dh text not null check (length(p256dh) between 20 and 200), auth text not null check (length(auth) between 8 and 100),
  created_at timestamptz not null default now(), unique (endpoint));
create index on push_subscriptions (user_id);
alter table push_subscriptions enable row level security;
create policy tenant_isolation on push_subscriptions using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
grant select, insert, update, delete on push_subscriptions to campusos_app;
