-- Easy onboarding: CSV links/enrolments, richer API scopes (website + agents), one-time sign-in links.

-- New import kinds and the new kinds of rows an import can create (for rollback).
alter table import_batches drop constraint import_batches_kind_check;
alter table import_batches add constraint import_batches_kind_check check (kind in ('learners','guardians','staff','classes','fees','links','enrolments'));
alter table import_items drop constraint import_items_entity_check;
-- link_user holds the "other side" of a link: the guardian for guardianships, the class for enrollments, the teacher for class_teachers.
alter table import_items add constraint import_items_entity_check check (entity in ('learners','users','classes','invoices','guardianships','enrollments','class_teachers'));
grant delete on enrollments, class_teachers to campusos_app;

-- API key scopes for a school website and for AI agents. `admin` acts as the owner who created the key.
alter table api_keys drop constraint api_keys_scopes_check;
alter table api_keys add constraint api_keys_scopes_check check (scopes <@ array[
  'enquiries:write','learners:read','admissions:read','invoices:read',
  'people:read','people:write','imports:write','attendance:read','auth:login','sso:issue','admin']);

-- Single-use sign-in links a website hands to the app (SSO). Only the hash is stored; links live five minutes.
create table sso_tokens (
  token_hash text primary key,
  user_id uuid not null references users(id),
  tenant_id uuid not null references tenants(id),
  key_id uuid references api_keys(id),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index on sso_tokens (expires_at);
