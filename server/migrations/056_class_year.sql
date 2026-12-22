-- A class belongs to the year in session, however it was made (screen, spreadsheet import or assistant), so that
-- the year-end rollover finds it (docs/ux-audit-2027.md).
create function class_default_year() returns trigger language plpgsql as $$
begin
  if new.year_id is null then
    new.year_id := (select id from academic_years where tenant_id = new.tenant_id and status = 'active' limit 1);
  end if;
  return new;
end $$;
create trigger class_default_year before insert on classes for each row execute function class_default_year();
update classes c set year_id = y.id from academic_years y where c.year_id is null and y.tenant_id = c.tenant_id and y.status = 'active';
