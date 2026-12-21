-- Recycle bin. A removal of something a person made (an event, a saved report, an exam session, a replaced grading scale, a learner's class
-- places on transfer) keeps a full snapshot of the rows, including the rows that hang off them, so it can be put back exactly: same ids, same
-- answers, same seats. The live tables stay clean (nothing deleted shows in lists, search or reports). Items are purged after 30 days, or by
-- the owner who types the name. Erasure requests and retention rules are separate and stay irreversible.
create table recycle_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  kind text not null check (kind in ('event','saved_report','exam_session','grade_scale','enrollments')),
  label text not null,
  payload jsonb not null,
  deleted_by uuid not null references users(id),
  deleted_at timestamptz not null default now(),
  purge_after timestamptz not null default now() + interval '30 days'
);
create index on recycle_items (tenant_id, deleted_at desc);
alter table recycle_items enable row level security;
create policy tenant_isolation on recycle_items
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
grant select, insert, delete on recycle_items to campusos_app;
