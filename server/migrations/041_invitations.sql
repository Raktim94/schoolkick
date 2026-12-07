-- Who was invited, when the link runs out, and whether the email failed, so the setup page can show it and resend.
alter table users add column invited_at timestamptz, add column invite_expires_at timestamptz, add column invite_error text;
