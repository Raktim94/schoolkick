-- #57 follow-ups: erasable staff notes, guardian account erasure, scheduled erase.
-- learner_notes stays append-only except one allowed change: blanking the body to the erased marker.
create function learner_notes_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'learner_notes is append-only'; end if;
  if new.body = '[Erased on request]' and (new.id, new.tenant_id, new.learner_id, new.category, new.actor_id, new.created_at)
       is not distinct from (old.id, old.tenant_id, old.learner_id, old.category, old.actor_id, old.created_at) then
    return new;
  end if;
  raise exception 'learner_notes is append-only';
end $$;
drop trigger learner_notes_immutable on learner_notes;
create trigger learner_notes_immutable before update or delete on learner_notes for each row execute function learner_notes_guard();
grant update (body) on learner_notes to campusos_app;
grant select (user_id), delete on sessions to campusos_app;
-- Scheduled erase: opt-in per kind; runs started by the server have no actor.
alter table retention_rules add column auto_erase boolean not null default false;
alter table erase_runs alter column actor_id drop not null;
grant update (auto_erase) on retention_rules to campusos_app;
