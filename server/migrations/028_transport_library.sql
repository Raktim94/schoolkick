-- Transport (#45) and library (#46). New notification templates for route changes and overdue books.
alter table notifications drop constraint notifications_template_check;
alter table notifications add constraint notifications_template_check check (template in ('attendance_absent','attendance_corrected','fee_reminder','results_released','substitution','homework_assigned','announcement','transport_change','library_overdue'));

create table transport_routes (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), name text not null check (length(name) between 1 and 80),
  morning_time time, evening_time time, active boolean not null default true, created_at timestamptz not null default now(), unique (tenant_id, name));
create table transport_stops (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), route_id uuid not null references transport_routes(id),
  name text not null check (length(name) between 1 and 120), seq int not null check (seq > 0), pickup_time time, unique (route_id, seq));
create table vehicles (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), reg_no text not null check (length(reg_no) between 2 and 20),
  capacity int not null check (capacity between 1 and 200), route_id uuid references transport_routes(id), unique (tenant_id, reg_no));
create table vehicle_documents (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), vehicle_id uuid not null references vehicles(id),
  kind text not null check (kind in ('insurance','fitness','permit','pollution','other')), expires_on date not null);
create table drivers (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), name text not null check (length(name) between 2 and 120),
  phone text, licence_no text, licence_expires_on date, vehicle_id uuid references vehicles(id));
create table transport_assignments (learner_id uuid primary key references learners(id), tenant_id uuid not null references tenants(id),
  route_id uuid not null references transport_routes(id), stop_id uuid references transport_stops(id), created_at timestamptz not null default now());
create table boarding_events (id bigserial primary key, tenant_id uuid not null references tenants(id), learner_id uuid not null references learners(id),
  day date not null, direction text not null check (direction in ('morning','evening')), boarded boolean not null, recorded_by uuid not null references users(id),
  unique (learner_id, day, direction));

create table library_books (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), title text not null check (length(title) between 1 and 200),
  author text, isbn text, created_at timestamptz not null default now());
create index on library_books (tenant_id, isbn);
create table library_copies (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), book_id uuid not null references library_books(id),
  barcode text not null check (length(barcode) between 1 and 40), lost boolean not null default false, unique (tenant_id, barcode));
create table library_loans (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), copy_id uuid not null references library_copies(id),
  learner_id uuid references learners(id), borrower_user_id uuid references users(id), issued_on date not null, due_on date not null,
  returned_on date, fine_invoice_id uuid references invoices(id), check ((learner_id is null) <> (borrower_user_id is null)));
create unique index one_open_loan_per_copy on library_loans (copy_id) where returned_on is null;   -- a copy cannot be issued twice
create table library_reservations (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), book_id uuid not null references library_books(id),
  learner_id uuid not null references learners(id), created_at timestamptz not null default now(), fulfilled boolean not null default false);
create table library_settings (tenant_id uuid primary key references tenants(id), fine_per_day_minor bigint not null default 0 check (fine_per_day_minor >= 0), loan_days int not null default 14 check (loan_days between 1 and 120));

do $$ declare t text; begin
  foreach t in array array['transport_routes','transport_stops','vehicles','vehicle_documents','drivers','transport_assignments','boarding_events','library_books','library_copies','library_loans','library_reservations','library_settings'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    execute format('grant select, insert, update, delete on %I to campusos_app', t);
  end loop;
end $$;
grant usage, select on sequence boarding_events_id_seq to campusos_app;
