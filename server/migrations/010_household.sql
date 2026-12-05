-- Household permissions. `guardianships` becomes a VIEW over `guardianship_grants` that contains only access that is in force today
-- (right kind, inside its effective dates). Every existing portal, fee, exam, notification and export query reads that view, so withdrawing or
-- expiring access takes effect on the next request, for open sessions and queued messages alike, with no per-query changes.
alter table guardianships rename to guardianship_grants;
alter table guardianship_grants
  add column kind text not null default 'guardian' check (kind in ('guardian','restricted')),   -- restricted = recorded, but never given access
  add column starts_on date, add column ends_on date,
  add column purpose text, add column authorized_by text,
  add column updated_at timestamptz not null default now();
create view guardianships with (security_invoker = true) as
  select g.tenant_id, g.user_id, g.learner_id, g.can_pay from guardianship_grants g
   where g.kind = 'guardian'
     and (g.starts_on is null or g.starts_on <= (now() at time zone (select t.timezone from tenants t where t.id = g.tenant_id))::date)
     and (g.ends_on   is null or g.ends_on   >= (now() at time zone (select t.timezone from tenants t where t.id = g.tenant_id))::date);
grant select, insert, update, delete on guardianships to campusos_app;

create table guardianship_history (
  id bigserial primary key,
  tenant_id uuid not null references tenants(id),
  learner_id uuid not null references learners(id),
  user_id uuid not null references users(id),
  change text not null,                 -- grant | update | withdraw | restrict
  kind text not null, can_pay boolean not null, starts_on date, ends_on date,
  purpose text, authorized_by text, note text,
  actor_id uuid not null references users(id),
  created_at timestamptz not null default now()
);
create table emergency_contacts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  learner_id uuid not null references learners(id),
  name text not null,
  relationship text not null,
  phone text,                           -- cleared on removal
  retain_until date not null,           -- operator-chosen retention; a removal or the date ends access to the details
  removed_at timestamptz, removal_reason text,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
do $$ declare t text; begin
  foreach t in array array['guardianship_history','emergency_contacts'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  end loop;
  execute 'create trigger guardianship_history_immutable before update or delete on guardianship_history for each row execute function forbid_mutation()';
end $$;
grant select, insert on guardianship_history to campusos_app;
grant select, insert, update on emergency_contacts to campusos_app;
grant select, insert, update, delete on guardianship_grants to campusos_app;
grant usage, select on all sequences in schema public to campusos_app;
