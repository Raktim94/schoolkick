# Accounts and sign-in security

**Password reset.** *Forgot your password?* emails a single-use link, valid 30 minutes, to the address on the account. The answer is identical whether or not the address has an account; a newer link voids the older one; using it signs out every device. Needs `SMTP_URL` (and `MAIL_FROM`); without it no email is sent. Requests are limited per address and per IP. The destination is the email an owner entered when creating the account, so check it when you add people.

**Two-step sign-in (TOTP).** Any user can turn it on under *Security* with any authenticator app (RFC 6238, 6 digits). Setup returns 10 one-time recovery codes, shown once. A used code cannot be replayed. Turning it off needs the password and a code. Secrets are stored encrypted (AES-256-GCM, key held in the server-only `app_secrets` table). `REQUIRE_STAFF_MFA=1` makes owners, registrars and finance staff enrol before they can use anything else.

**Lost phone and codes.** An *owner* can reset another person's second factor (`POST /api/v1/users/:id/mfa/reset`, audited, signs them out) after verifying who they are. Owners cannot reset themselves: keep their recovery codes safe, or have a second owner. Last resort for the only owner: `update users set mfa_enabled=false, totp_secret=null where email='...'` on the database, which is why the database must be protected.

**Sessions.** *Security* lists signed-in devices, signs out one or all. Changing the password, enabling or disabling two-step sign-in and resetting a password end the other sessions.

**Proxies and abuse limits.** Sign-in, sign-up, reset requests and reset attempts have separate limits. They key on the client address: behind a reverse proxy or tunnel leave `TRUST_PROXY=1` (uses the first `X-Forwarded-For`); if the app port is exposed directly set `TRUST_PROXY=0` so a forged header cannot dodge the limits. Limits are in memory, per process.
