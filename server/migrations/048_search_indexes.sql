-- Indexes for record search (name, admission number, phone digits, invoice number). Substring search needs trigram indexes (pg_trgm, a standard
-- contrib extension that a non-superuser may create). If the extension cannot be created here, plain prefix indexes are made instead and search
-- still works, just without the substring speed-up. The expressions below are exactly the ones server/src/modules/search.ts queries.
do $$
declare have boolean;
begin
  begin create extension if not exists pg_trgm; exception when others then raise notice 'pg_trgm not available (%), using prefix indexes', sqlerrm; end;
  select exists (select 1 from pg_extension where extname = 'pg_trgm') into have;
  if have then
    create index if not exists learners_name_trgm on learners using gin (lower(name) gin_trgm_ops);
    create index if not exists learners_external_trgm on learners using gin (lower(external_id) gin_trgm_ops);
    create index if not exists users_name_trgm on users using gin (lower(name) gin_trgm_ops);
    create index if not exists users_email_trgm on users using gin (lower(email) gin_trgm_ops);
    create index if not exists staff_employee_trgm on staff_profiles using gin (lower(employee_no) gin_trgm_ops);
    create index if not exists staff_phone_trgm on staff_profiles using gin (regexp_replace(phone, '\D', '', 'g') gin_trgm_ops);
    create index if not exists contacts_phone_trgm on emergency_contacts using gin (regexp_replace(phone, '\D', '', 'g') gin_trgm_ops);
    create index if not exists invoices_number_trgm on invoices using gin (regexp_replace(lower(number), '[^a-z0-9]', '', 'g') gin_trgm_ops);
  else
    create index if not exists learners_name_prefix on learners (tenant_id, lower(name) text_pattern_ops);
    create index if not exists users_name_prefix on users (tenant_id, lower(name) text_pattern_ops);
    create index if not exists invoices_number_prefix on invoices (tenant_id, lower(number) text_pattern_ops);
  end if;
end $$;
