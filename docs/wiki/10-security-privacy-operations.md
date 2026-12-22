# 10. Security, privacy, backups, operations

Canonical: [`SECURITY.md`](../../SECURITY.md) (reporting: GitHub private vulnerability report or the contact there; do not file public issues).

## Controls present (verified in source/tests)
scrypt password hashing · hashed opaque session tokens · HttpOnly SameSite cookies · CSRF header + origin check · strict CSP · default-deny role checks · PostgreSQL RLS · append-only attendance, audit and financial rows · rate limits kept in PostgreSQL · two-step sign-in and email password reset ([18](18-accounts-and-sign-in-security.md)) · read-only container, dropped capabilities · webhooks only to public HTTPS addresses, checked again at connection time · spreadsheet-formula guard on CSV exports.

## Data rights
- **Export** (owner): every table that belongs to the school, without password hashes, sessions or signing secrets.
- **Deletion request** (owner approves): removes or blanks the learner's details, including sign-in, messages, certificates and report cards. Attendance, money and audit rows are kept as records without the personal details that can be removed.
- Backups you made earlier still contain erased data until you delete them.

## Not present
Independent security, accessibility or legal audit · a tested backup procedure for your server ([17](17-backup-and-recovery.md)) · incident process · encryption at rest (rely on disk/DB encryption you configure).

## Operator responsibilities
You run the server: HTTPS, OS patching, database access, backups, retention, notices to families, and compliance with local children's-data law. Jurisdiction-specific legal review is needed before any compliance claim (for India, the DPDP Rules 2025 require verifiable parental consent for children's data except for essential services such as education, per the [PIB explainer](https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf); the exact exemption conditions need Gazette-level review with counsel).

## Backup and restore (generic PostgreSQL practice; the project ships no tested procedure)
```sh
docker compose -f deploy/docker-compose.yml --env-file deploy/.env exec -T db \
  pg_dump -U schoolkick -Fc schoolkick > schoolkick-$(date +%F).dump
# restore into an empty database:
docker compose ... exec -T db pg_restore -U schoolkick -d schoolkick --clean --if-exists < schoolkick-YYYY-MM-DD.dump
```
Store dumps encrypted and off the server. **Practise a restore on a spare machine before relying on it.** Treat dumps as sensitive: they hold children's data.

## High-sensitivity data (design rule for future modules)
GPS, health, payroll, payments and minors' identity: deny by default, minimise, keep out of logs and screenshots, define retention before collecting.
