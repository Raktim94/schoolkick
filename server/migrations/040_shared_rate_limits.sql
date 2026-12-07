-- Rate limits kept in the database, so they survive a restart and are shared by every server process.
-- The key is a hash (sign-in limits are keyed by email and address, which should not sit in a table in the clear).
create table rate_limits (
  key text primary key,
  n integer not null,
  reset_at timestamptz not null
);
create index on rate_limits (reset_at);
grant select, insert, update, delete on rate_limits to campusos_app;
