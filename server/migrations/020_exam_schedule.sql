-- Exam timetable with clashes impossible at the database level (btree_gist exclusion constraints), seating with room capacity,
-- and an invigilator roster. Overlapping time ranges are refused for a class, a room, a learner and an invigilator.
create extension if not exists btree_gist;
alter table rooms add column capacity int check (capacity is null or capacity > 0);

create table exam_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null,
  class_id uuid not null references classes(id),
  subject_id uuid not null references subjects(id),
  room_id uuid references rooms(id),
  day date not null,
  starts_at time not null,
  ends_at time not null,
  during tstzrange generated always as (tstzrange(((day + starts_at) at time zone 'UTC'), ((day + ends_at) at time zone 'UTC'), '[)')) stored,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  exclude using gist (class_id with =, during with &&),
  exclude using gist (room_id with =, during with &&) where (room_id is not null)
);
create table exam_seats (
  session_id uuid not null references exam_sessions(id),
  tenant_id uuid not null references tenants(id),
  learner_id uuid not null references learners(id),
  seat_no int not null check (seat_no > 0),
  during tstzrange not null,
  primary key (session_id, learner_id),
  unique (session_id, seat_no),
  exclude using gist (learner_id with =, during with &&)
);
create table exam_invigilators (
  session_id uuid not null references exam_sessions(id),
  tenant_id uuid not null references tenants(id),
  user_id uuid not null references users(id),
  during tstzrange not null,
  primary key (session_id, user_id),
  exclude using gist (user_id with =, during with &&)
);
do $$ declare t text; begin
  foreach t in array array['exam_sessions','exam_seats','exam_invigilators'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
grant select, insert, delete on exam_sessions, exam_seats, exam_invigilators to campusos_app;
grant update (capacity) on rooms to campusos_app;
