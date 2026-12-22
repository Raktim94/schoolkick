-- India school identifiers (issue #77): UDISE school code, Permanent Education Number (PEN) and APAAR ID. Aadhaar numbers are deliberately not stored.
alter table tenants add column udise_code text;
alter table learner_profiles add column pen text;
alter table learner_profiles add column apaar_id text;
create unique index learner_profiles_pen_unique on learner_profiles (tenant_id, pen) where pen is not null;
create unique index learner_profiles_apaar_unique on learner_profiles (tenant_id, apaar_id) where apaar_id is not null;
grant update (udise_code) on tenants to campusos_app;
