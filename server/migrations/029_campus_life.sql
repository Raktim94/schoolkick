-- Hostel (#47), health and incidents (#48), inventory and purchasing (#49), certificates and activities (#50).
alter table notifications drop constraint notifications_template_check;
alter table notifications add constraint notifications_template_check check (template in ('attendance_absent','attendance_corrected','fee_reminder','results_released','substitution','homework_assigned','announcement','transport_change','library_overdue','outpass','incident_notice'));
alter table retention_rules drop constraint retention_rules_data_type_check;
alter table retention_rules add constraint retention_rules_data_type_check check (data_type in ('notifications','visitors','financial','clinic_visits','incidents'));

-- ---- hostel ----
create table hostel_blocks (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), name text not null check (length(name) between 1 and 60), unique (tenant_id, name));
create table hostel_rooms (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), block_id uuid not null references hostel_blocks(id), name text not null check (length(name) between 1 and 40), unique (block_id, name));
create table hostel_beds (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), room_id uuid not null references hostel_rooms(id), label text not null check (length(label) between 1 and 20), unique (room_id, label));
create table hostel_allocations (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), bed_id uuid not null references hostel_beds(id), learner_id uuid not null references learners(id),
  from_on date not null default current_date, to_on date, created_by uuid not null references users(id));
create unique index one_learner_per_bed_now on hostel_allocations (bed_id) where to_on is null;      -- a bed cannot be double-allocated
create unique index one_bed_per_learner_now on hostel_allocations (learner_id) where to_on is null;
create table hostel_outpasses (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), learner_id uuid not null references learners(id),
  leave_at timestamptz not null, return_by timestamptz not null, reason text not null, status text not null default 'pending' check (status in ('pending','approved','rejected','returned')),
  decided_by uuid references users(id), guardian_notified boolean not null default false, created_by uuid not null references users(id), created_at timestamptz not null default now(), check (return_by > leave_at));
create table mess_menus (tenant_id uuid not null references tenants(id), day date not null, meal text not null check (meal in ('breakfast','lunch','snacks','dinner')), menu text not null, primary key (tenant_id, day, meal));
create table mess_attendance (tenant_id uuid not null references tenants(id), learner_id uuid not null references learners(id), day date not null, meal text not null check (meal in ('breakfast','lunch','snacks','dinner')), primary key (learner_id, day, meal));
create table hostel_visitors (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), learner_id uuid not null references learners(id), visitor_name text not null, relation text, in_at timestamptz not null default now(), out_at timestamptz, created_by uuid not null references users(id));
create table hostel_complaints (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), learner_id uuid references learners(id), body text not null check (length(body) between 3 and 1000), status text not null default 'open' check (status in ('open','resolved')), resolution text, created_by uuid not null references users(id), created_at timestamptz not null default now());

-- ---- health, clinic, incidents ----
create table health_notes (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), learner_id uuid not null references learners(id),
  kind text not null check (kind in ('allergy','condition','note')), body text not null check (length(body) between 1 and 500), alert boolean not null default false, removed_at timestamptz, created_by uuid not null references users(id), created_at timestamptz not null default now());
create table clinic_visits (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), learner_id uuid not null references learners(id),
  visited_at timestamptz not null default now(), complaint text not null, action text, created_by uuid not null references users(id));
create table incidents (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), learner_id uuid not null references learners(id),
  kind text not null check (kind in ('incident','discipline')), severity text not null check (severity in ('low','medium','high')), description text not null check (length(description) between 3 and 2000),
  action_taken text, notify_guardian boolean not null default false, status text not null default 'open' check (status in ('open','closed')), created_by uuid not null references users(id), created_at timestamptz not null default now());

-- ---- inventory, assets, purchasing ----
create table inv_items (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), name text not null check (length(name) between 1 and 120), unit text not null default 'each', reorder_level int not null default 0 check (reorder_level >= 0), unique (tenant_id, name));
create table inv_moves (id bigserial primary key, tenant_id uuid not null references tenants(id), item_id uuid not null references inv_items(id), qty int not null check (qty <> 0), reason text not null check (length(reason) between 2 and 200), actor_id uuid not null references users(id), created_at timestamptz not null default now());
create table vendors (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), name text not null check (length(name) between 2 and 120), phone text, unique (tenant_id, name));
create table assets (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), tag text not null check (length(tag) between 1 and 40), name text not null check (length(name) between 1 and 120),
  assigned_to text, location text, status text not null default 'in_use' check (status in ('in_use','in_repair','retired')), unique (tenant_id, tag));
create table asset_maintenance (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), asset_id uuid not null references assets(id), done_on date not null, note text not null, cost_minor bigint not null default 0 check (cost_minor >= 0), actor_id uuid not null references users(id));
create table purchase_requests (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), description text not null check (length(description) between 3 and 300), qty int not null check (qty > 0),
  est_cost_minor bigint not null check (est_cost_minor >= 0), vendor_id uuid references vendors(id), status text not null default 'pending' check (status in ('pending','approved','rejected','ordered','received')),
  requested_by uuid not null references users(id), decided_by uuid references users(id), decided_at timestamptz, created_at timestamptz not null default now(),
  check (decided_by is null or decided_by <> requested_by));   -- the approver is never the requester

-- ---- certificates, clubs, achievements ----
create table certificates (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), learner_id uuid not null references learners(id), kind text not null check (kind in ('bonafide','transfer','character','participation')),
  number text not null, code text not null unique, body text not null, detail text, issued_by uuid not null references users(id), issued_at timestamptz not null default now(), unique (tenant_id, number));
create table clubs (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), name text not null check (length(name) between 2 and 80), kind text not null check (kind in ('club','sport')), unique (tenant_id, name));
create table club_members (club_id uuid not null references clubs(id), learner_id uuid not null references learners(id), tenant_id uuid not null references tenants(id), joined_on date not null default current_date, primary key (club_id, learner_id));
create table achievements (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), learner_id uuid not null references learners(id), club_id uuid references clubs(id), title text not null check (length(title) between 2 and 200), achieved_on date not null, created_by uuid not null references users(id));

do $$ declare t text; begin
  foreach t in array array['hostel_blocks','hostel_rooms','hostel_beds','hostel_allocations','hostel_outpasses','mess_menus','mess_attendance','hostel_visitors','hostel_complaints','health_notes','clinic_visits','incidents','inv_items','inv_moves','vendors','assets','asset_maintenance','purchase_requests','certificates','clubs','club_members','achievements'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant_isolation on %I using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    execute format('grant select, insert, update, delete on %I to campusos_app', t);
  end loop;
  foreach t in array array['inv_moves','certificates'] loop
    execute format('revoke update, delete on %I from campusos_app', t);
    execute format('create trigger %I before update or delete on %I for each row execute function forbid_mutation()', t || '_immutable', t);
  end loop;
end $$;
grant usage, select on sequence inv_moves_id_seq to campusos_app;
