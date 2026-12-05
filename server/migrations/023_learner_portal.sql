-- Learner portal: a learner can have their own sign-in. Under 13 (or with no date of birth recorded) a linked guardian must consent first,
-- and a guardian can switch the account off at any time. Learners never see fees.
alter table users drop constraint if exists users_roles_check;
alter table users add constraint users_roles_check check (roles <@ array['owner','registrar','teacher','finance','guardian','learner']);
create table learner_accounts (
  user_id uuid primary key references users(id),
  learner_id uuid not null unique references learners(id),
  tenant_id uuid not null references tenants(id),
  consent_by uuid references users(id),
  consent_at timestamptz,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references users(id)
);
alter table learner_accounts enable row level security;
create policy tenant_isolation on learner_accounts
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
grant select, insert, update (revoked_at, revoked_by) on learner_accounts to campusos_app;
