# Backup, restore and export

A Docker volume is **not** a backup. Use the scripts in `deploy/`.

## Encrypted backups
```bash
echo 'a long random passphrase' | sudo tee /root/.schoolkick-backup-key >/dev/null && sudo chmod 600 /root/.schoolkick-backup-key
sudo BACKUP_PASSPHRASE_FILE=/root/.schoolkick-backup-key BACKUP_DIR=/var/backups/schoolkick \
  COMPOSE_ENV_FILE=deploy/.env ./deploy/backup.sh
```
Each run writes `schoolkick-<UTC>.dump.gpg` (PostgreSQL custom format, AES-256) and a `.meta.json` with the creation time, size, SHA-256 and the running source revision. Files are mode 0600, retention is `RETENTION_DAYS` (default 14), and a failed run leaves no partial file and POSTs to `ALERT_WEBHOOK_URL` if set.

Keep the passphrase **off the machine that holds the backups** (password manager plus a printed copy). Without it the backups cannot be read. Copy `BACKUP_DIR` off the host (another disk, object storage, another site); the script does not do that for you.

Schedule it (systemd timer):
```ini
# /etc/systemd/system/schoolkick-backup.service
[Service]
Type=oneshot
Environment=BACKUP_PASSPHRASE_FILE=/root/.schoolkick-backup-key BACKUP_DIR=/var/backups/schoolkick COMPOSE_ENV_FILE=/opt/schoolkick/deploy/.env ALERT_WEBHOOK_URL=
ExecStart=/opt/schoolkick/deploy/backup.sh
# /etc/systemd/system/schoolkick-backup.timer
[Timer]
OnCalendar=*-*-* 02:30:00
Persistent=true
[Install]
WantedBy=timers.target
```
Also alert when no new `.meta.json` has appeared for 26 hours (a silent timer is the usual failure).

## Restore and drill
`./deploy/restore.sh <file>` restores into the installation (it replaces the database). `./deploy/restore-drill.sh <file>` restores into a throwaway Compose project, checks that attendance history is still append-only, that every settled payment has a receipt, and that the app serves requests, then prints the restore time. Run a drill after the first backup, after every upgrade that adds a migration, and at least quarterly, and write the date and time taken in your own log.

## Targets (operator's choice)
- **RPO** = the backup interval (daily timer: up to 24 hours of records lost). Run it more often for a bigger school.
- **RTO** = the time the drill reports plus the time to find the passphrase and the backup file.
Neither is promised until you have measured them with a drill on your hardware.

## Machine-readable export
`GET /api/v1/export` (owner only, session cookie) returns one JSON document: `schemaVersion`, `exportedAt`, `tenant`, `counts`, and `data` with one array per table (learners, classes, class_teachers, enrollments, guardianships, attendance_events, invoices, invoice_voids, payments, payment_events, receipts, refund_requests, refund_decisions, refunds, exams, exam_registrations, exam_decisions, audit_events, users). Columns are the database column names. Password hashes, sessions and server secrets are excluded. Every download is written to the audit log (`export.download`). Increase `schemaVersion` whenever a table is removed or a column is renamed.
