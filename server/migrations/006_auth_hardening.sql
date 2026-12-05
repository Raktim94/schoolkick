-- Session management, TOTP second factor with recovery codes, and single-use password-reset tokens.
alter table sessions add column id uuid not null default gen_random_uuid(), add column ip text, add column user_agent text,
  add column last_seen timestamptz not null default now();
create unique index on sessions (id);

alter table users add column totp_secret text,            -- AES-256-GCM, key in app_secrets (never granted to the app role)
  add column mfa_enabled boolean not null default false,
  add column mfa_recovery text[] not null default '{}',   -- sha256 of unused one-time codes
  add column totp_last_step bigint not null default 0,    -- blocks replay of an accepted code
  add column pw_changed_at timestamptz not null default now();

create table password_resets (
  token_hash text primary key,
  user_id uuid not null references users(id),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index on password_resets (user_id);
