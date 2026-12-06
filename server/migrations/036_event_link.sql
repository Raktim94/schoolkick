-- Event attachments are links only (#43): the school's own document or photo page; nothing is stored here.
alter table school_events add column link text check (link is null or (link ~ '^https://' and length(link) <= 500));
