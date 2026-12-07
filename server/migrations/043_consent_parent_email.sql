-- A parent is emailed (one message per parent, not per student) when a student sign-in is waiting for their consent, and reminded once after 7 days.
alter table learner_account_requests
  add column parent_emailed_at timestamptz,
  add column parent_reminded_at timestamptz,
  add column notify_error text;
