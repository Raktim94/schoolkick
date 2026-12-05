-- School events calendar with RSVP, and moderated two-way parent-teacher messages (#43).
create table school_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  title text not null,
  details text,
  location text,
  starts_on date not null,
  ends_on date not null,
  audience jsonb not null default '{"kind":"all"}',
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create index on school_events (tenant_id, starts_on);
create table event_rsvps (
  event_id uuid not null references school_events(id) on delete cascade,
  user_id uuid not null references users(id),
  tenant_id uuid not null references tenants(id),
  response text not null check (response in ('yes','no','maybe')),
  updated_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
create table parent_threads (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  learner_id uuid not null references learners(id),
  guardian_id uuid not null references users(id),
  teacher_id uuid not null references users(id),
  subject text not null,
  escalated_at timestamptz,
  escalated_by uuid references users(id),
  created_at timestamptz not null default now()
);
create index on parent_threads (tenant_id, guardian_id);
create index on parent_threads (tenant_id, teacher_id);
create table parent_messages (                        -- append-only: a sent message is never edited or deleted
  id bigserial primary key,
  thread_id uuid not null references parent_threads(id),
  tenant_id uuid not null references tenants(id),
  sender_id uuid not null references users(id),
  body text not null,
  after_hours boolean not null default false,
  created_at timestamptz not null default now()
);
create index on parent_messages (thread_id, id);
create table parent_thread_reads (
  thread_id uuid not null references parent_threads(id),
  user_id uuid not null references users(id),
  tenant_id uuid not null references tenants(id),
  last_id bigint not null,
  primary key (thread_id, user_id)
);
do $$ declare t text; begin
  foreach t in array array['school_events','event_rsvps','parent_threads','parent_messages','parent_thread_reads'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
grant select, insert, delete on school_events to campusos_app;
grant select, insert, update (response, updated_at) on event_rsvps to campusos_app;
grant select, insert, update (escalated_at, escalated_by) on parent_threads to campusos_app;
grant select, insert on parent_messages to campusos_app;
grant usage, select on sequence parent_messages_id_seq to campusos_app;
grant select, insert, update (last_id) on parent_thread_reads to campusos_app;
