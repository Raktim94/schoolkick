-- Accounts created by an import or the API have a random password nobody knows. Until the person chooses their own, the account is "pending",
-- so the setup guide can show who still needs an invitation and send it without nagging people who are already in.
alter table users add column setup_pending boolean not null default false;
