-- A deletion request also has to reach the copies of a learner's details held outside their own record. Records that are otherwise
-- append-only allow exactly one change: replacing the personal text with the erased marker, with every other column unchanged.
create function report_card_erase_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.data->'learner'->>'name' = 'Erased learner' and (new.data - 'learner') = (old.data - 'learner')
     and (to_jsonb(new) - 'data') = (to_jsonb(old) - 'data') then return new; end if;
  raise exception 'report_cards is append-only';
end $$;
drop trigger report_cards_immutable on report_cards;
create trigger report_cards_immutable before update or delete on report_cards for each row execute function report_card_erase_guard();
grant update (data) on report_cards to campusos_app;

create function certificate_erase_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.body = '[Erased on request]' and new.detail is null
     and (to_jsonb(new) - 'body' - 'detail') = (to_jsonb(old) - 'body' - 'detail') then return new; end if;
  raise exception 'certificates is append-only';
end $$;
drop trigger if exists certificates_immutable on certificates;
create trigger certificates_immutable before update or delete on certificates for each row execute function certificate_erase_guard();
grant update (body, detail) on certificates to campusos_app;

grant update (email, notify_error) on learner_account_requests to campusos_app;
grant update (person_name, phone) on pickup_authorisations to campusos_app;
grant update (reason) on early_leave_requests to campusos_app;
grant update (subject) on parent_threads to campusos_app;
grant update (body) on parent_messages to campusos_app;
