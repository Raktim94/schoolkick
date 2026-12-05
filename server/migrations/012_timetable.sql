-- Timetable: periods, rooms and weekly slots with database-enforced conflict rules. A slot is never edited: changing it ends the old one
-- (ended_on) and creates a new one, so past timetables and the attendance recorded against them keep their meaning.
create table periods (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null,
  ordinal int not null,
  starts_at time not null,
  ends_at time not null,
  check (ends_at > starts_at),
  unique (tenant_id, ordinal)
);
create table rooms (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null,
  unique (tenant_id, name)
);
create table timetable_slots (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  year_id uuid not null references academic_years(id),
  class_id uuid not null references classes(id),
  subject_id uuid references subjects(id),
  teacher_id uuid not null references users(id),
  room_id uuid references rooms(id),
  period_id uuid not null references periods(id),
  weekday int not null check (weekday between 1 and 7),   -- 1 = Monday
  starts_on date not null,
  ended_on date,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
-- Conflicts are impossible, not just discouraged: a class, a teacher and a room can each be in one place per period.
create unique index slot_class_free on timetable_slots (year_id, weekday, period_id, class_id) where ended_on is null;
create unique index slot_teacher_free on timetable_slots (year_id, weekday, period_id, teacher_id) where ended_on is null;
create unique index slot_room_free on timetable_slots (year_id, weekday, period_id, room_id) where ended_on is null and room_id is not null;
create table substitutions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  slot_id uuid not null references timetable_slots(id),
  day date not null,
  substitute_id uuid references users(id),                 -- null = lesson cancelled
  reason text not null,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (slot_id, day)
);
-- Optional lesson-level attendance, kept apart from whole-day attendance so neither distorts the other.
create table session_attendance (
  id bigserial primary key,
  tenant_id uuid not null references tenants(id),
  slot_id uuid not null references timetable_slots(id),
  day date not null,
  learner_id uuid not null references learners(id),
  status text not null check (status in ('present','absent','late','excused')),
  actor_id uuid not null references users(id),
  created_at timestamptz not null default now()
);
create index on session_attendance (slot_id, day, learner_id, id desc);
do $$ declare t text; begin
  foreach t in array array['periods','rooms','timetable_slots','substitutions','session_attendance'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  end loop;
  execute 'create trigger session_attendance_immutable before update or delete on session_attendance for each row execute function forbid_mutation()';
end $$;
grant select, insert on periods, rooms, substitutions, session_attendance to campusos_app;
grant select, insert, update (ended_on) on timetable_slots to campusos_app;
grant usage, select on all sequences in schema public to campusos_app;
