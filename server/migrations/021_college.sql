-- College academics: programmes, courses with prerequisites, sections, registration, final grades (append-only), GPA/CGPA, backlogs, degree audit.
create table programmes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null,
  duration_terms int not null check (duration_terms > 0),
  credits_required numeric(5,1) not null check (credits_required > 0),
  max_credits_per_term numeric(4,1) not null default 24 check (max_credits_per_term > 0),
  unique (tenant_id, name)
);
create table courses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  code text not null,
  title text not null,
  credits numeric(3,1) not null check (credits > 0),
  unique (tenant_id, code)
);
create table programme_courses (
  programme_id uuid not null references programmes(id),
  course_id uuid not null references courses(id),
  tenant_id uuid not null references tenants(id),
  kind text not null check (kind in ('core','elective')),
  term_no int,
  primary key (programme_id, course_id)
);
create table course_prerequisites (
  course_id uuid not null references courses(id),
  requires_course_id uuid not null references courses(id),
  tenant_id uuid not null references tenants(id),
  primary key (course_id, requires_course_id),
  check (course_id <> requires_course_id)
);
create table sections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  course_id uuid not null references courses(id),
  term_id uuid not null references terms(id),
  code text not null,
  teacher_id uuid references users(id),
  capacity int not null check (capacity > 0),
  unique (course_id, term_id, code)
);
create table learner_programmes (
  learner_id uuid primary key references learners(id),
  tenant_id uuid not null references tenants(id),
  programme_id uuid not null references programmes(id),
  started_on date not null default current_date
);
create table registrations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  section_id uuid not null references sections(id),
  learner_id uuid not null references learners(id),
  state text not null default 'registered' check (state in ('registered','dropped')),
  created_at timestamptz not null default now(),
  unique (section_id, learner_id)
);
create table grade_scale (
  tenant_id uuid not null references tenants(id),
  letter text not null,
  points numeric(3,1) not null check (points between 0 and 10),
  passing boolean not null,
  primary key (tenant_id, letter)
);
create table course_results (                         -- append-only; the latest row for a registration is its grade
  id bigserial primary key,
  tenant_id uuid not null references tenants(id),
  registration_id uuid not null references registrations(id),
  letter text not null,
  points numeric(3,1) not null,
  passing boolean not null,
  reason text,
  actor_id uuid not null references users(id),
  created_at timestamptz not null default now()
);
create index on course_results (registration_id, id desc);
do $$ declare t text; begin
  foreach t in array array['programmes','courses','programme_courses','course_prerequisites','sections','learner_programmes','registrations','grade_scale','course_results'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  end loop;
  execute 'create trigger course_results_immutable before update or delete on course_results for each row execute function forbid_mutation()';
end $$;
grant select, insert on programmes, courses, programme_courses, course_prerequisites, sections, learner_programmes, grade_scale, course_results to campusos_app;
grant select, insert, update (state) on registrations to campusos_app;
grant update on learner_programmes to campusos_app;
grant delete on grade_scale to campusos_app;
grant usage, select on all sequences in schema public to campusos_app;
