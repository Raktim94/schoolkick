#!/usr/bin/env bash
# Encrypted PostgreSQL backup for a Docker Compose SchoolKick install.
#   BACKUP_PASSPHRASE_FILE=/root/.schoolkick-backup-key BACKUP_DIR=/var/backups/schoolkick ./deploy/backup.sh
# Output per run: schoolkick-<UTC time>.dump.gpg (AES-256) + .meta.json (version, source revision, size, sha256 of the encrypted file).
# Keep the passphrase file OFF the same disk as the backups. A volume copy alone is not a backup.
# Env: BACKUP_DIR (default ./backups) · BACKUP_PASSPHRASE_FILE (required) · RETENTION_DAYS (default 14) · COMPOSE_FILE · COMPOSE_ENV_FILE
#      ALERT_WEBHOOK_URL (POSTed on failure) · DUMP_CMD (override the dump command, used by tests)
set -Eeuo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
dir="${BACKUP_DIR:-./backups}"; keep="${RETENTION_DAYS:-14}"
pass="${BACKUP_PASSPHRASE_FILE:?set BACKUP_PASSPHRASE_FILE to a file holding the encryption passphrase}"
compose=(docker compose -f "${COMPOSE_FILE:-$here/docker-compose.yml}" ${COMPOSE_ENV_FILE:+--env-file "$COMPOSE_ENV_FILE"})
alert() { [ -n "${ALERT_WEBHOOK_URL:-}" ] && curl -fsS -m 15 -X POST -H 'content-type: application/json' -d "{\"text\":\"SchoolKick backup FAILED on $(hostname): $1\"}" "$ALERT_WEBHOOK_URL" >/dev/null || true; }
trap 'rc=$?; alert "line $LINENO exit $rc"; rm -f "${tmp:-/nonexistent}"; exit $rc' ERR
[ -s "$pass" ] || { echo "passphrase file $pass is missing or empty" >&2; false; }
umask 077; mkdir -p "$dir"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"; out="$dir/schoolkick-$stamp.dump.gpg"; tmp="$out.partial"
if [ -n "${DUMP_CMD:-}" ]; then dump=(bash -c "$DUMP_CMD"); else dump=("${compose[@]}" exec -T db pg_dump -U schoolkick -d schoolkick --format=custom --no-owner); fi
"${dump[@]}" | gpg --batch --yes --quiet --symmetric --cipher-algo AES256 --passphrase-file "$pass" -o "$tmp"
[ -s "$tmp" ] || { echo "empty backup" >&2; false; }
mv "$tmp" "$out"
revision="$("${compose[@]}" ps -q app 2>/dev/null | head -1 | xargs -r docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' 2>/dev/null || true)"
printf '{"created":"%s","file":"%s","bytes":%s,"sha256":"%s","sourceRevision":"%s","format":"pg_dump custom, gpg AES256"}\n' \
  "$stamp" "$(basename "$out")" "$(stat -c %s "$out")" "$(sha256sum "$out" | cut -d' ' -f1)" "${revision:-unknown}" > "${out%.gpg}.meta.json"
find "$dir" -maxdepth 1 -name 'schoolkick-*.dump.gpg' -mtime "+$keep" -print -delete | sed 's/^/pruned /'
find "$dir" -maxdepth 1 -name 'schoolkick-*.meta.json' -mtime "+$keep" -delete
echo "backup ok: $out"
