-- Homework, syllabus coverage, lesson plans and announcements. New notification templates for the outbox (generic wording only).
alter table notifications drop constraint if exists notifications_template_check;
alter table notifications add constraint notifications_template_check check (template in ('attendance_absent','attendance_corrected','fee_reminder','results_released','substitution','homework_assigned','announcement'));

create table homework (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  class_id uuid not null references classes(id),
  subject_id uuid references subjects(id),
  title text not null,
  details text,
  link text check (link is null or link ~ '^https?://'),
  due_on date not null,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
create index on homework (tenant_id, class_id, due_on);
create table homework_status (                       -- append-only: the latest row per learner counts
  id bigserial primary key,
  tenant_id uuid not null references tenants(id),
  homework_id uuid not null references homework(id),
  learner_id uuid not null references learners(id),
  status text not null check (status in ('done','late','missing')),
  actor_id uuid not null references users(id),
  created_at timestamptz not null default now()
);
create index on homework_status (homework_id, learner_id, id desc);
create table syllabus_units (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  class_id uuid not null references classes(id),
  subject_id uuid not null references subjects(id),
  title text not null,
  ordinal int not null default 1,
  unique (class_id, subject_id, title)
);
create table syllabus_progress (                     -- append-only history of percent covered
  id bigserial primary key,
  tenant_id uuid not null references tenants(id),
  unit_id uuid not null references syllabus_units(id),
  percent int not null check (percent between 0 and 100),
  actor_id uuid not null references users(id),
  created_at timestamptz not null default now()
);
create index on syllabus_progress (unit_id, id desc);
create table lesson_plans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  class_id uuid not null references classes(id),
  subject_id uuid references subjects(id),
  day date not null,
  title text not null,
  objectives text,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
create index on lesson_plans (tenant_id, class_id, day);

create table announcements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  title text not null,
  body text not null,
  audience jsonb not null,                           -- {"kind":"all"} or {"kind":"class","classIds":[...]}
  state text not null default 'draft' check (state in ('draft','published')),
  publish_at timestamptz,                            -- set = scheduled; the worker publishes it when due
  published_at timestamptz,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
create table announcement_reads (
  announcement_id uuid not null references announcements(id),
  user_id uuid not null references users(id),
  tenant_id uuid not null references tenants(id),
  read_at timestamptz not null default now(),
  primary key (announcement_id, user_id)
);
do $$ declare t text; begin
  foreach t in array array['homework','homework_status','syllabus_units','syllabus_progress','lesson_plans','announcements','announcement_reads'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  end loop;
  execute 'create trigger homework_status_immutable before update or delete on homework_status for each row execute function forbid_mutation()';
  execute 'create trigger syllabus_progress_immutable before update or delete on syllabus_progress for each row execute function forbid_mutation()';
end $$;
grant select, insert on homework, homework_status, syllabus_units, syllabus_progress, lesson_plans, announcement_reads to campusos_app;
grant select, insert, update (state, published_at, publish_at) on announcements to campusos_app;
grant usage, select on all sequences in schema public to campusos_app;
