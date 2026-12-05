-- Learner profile details and an append-only record of staff notes. Notes are never edited or deleted; a correction is a new note.
create table learner_profiles (
  learner_id uuid primary key references learners(id),
  tenant_id uuid not null references tenants(id),
  dob date,
  gender text check (gender in ('female','male','other','undisclosed')),
  address text,
  previous_school text,
  medical_alert text,                     -- short alert shown to staff (allergy, medication). Not a medical record.
  updated_by uuid references users(id),
  updated_at timestamptz not null default now()
);
create table learner_notes (
  id bigserial primary key,
  tenant_id uuid not null references tenants(id),
  learner_id uuid not null references learners(id),
  category text not null check (category in ('academic','pastoral','attendance','family','other')),
  body text not null check (length(body) between 1 and 2000),
  actor_id uuid not null references users(id),
  created_at timestamptz not null default now()
);
create index on learner_notes (learner_id, id desc);
do $$ declare t text; begin
  foreach t in array array['learner_profiles','learner_notes'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  end loop;
  execute 'create trigger learner_notes_immutable before update or delete on learner_notes for each row execute function forbid_mutation()';
end $$;
grant select, insert, update on learner_profiles to campusos_app;
grant select, insert on learner_notes to campusos_app;
grant usage, select on all sequences in schema public to campusos_app;
