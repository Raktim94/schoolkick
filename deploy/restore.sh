#!/usr/bin/env bash
# Restore an encrypted backup into a Compose project. DESTRUCTIVE for the target database.
#   BACKUP_PASSPHRASE_FILE=... ./deploy/restore.sh /path/schoolkick-<stamp>.dump.gpg
# For a drill, point it at a throwaway project:  COMPOSE_PROJECT_NAME=schoolkick-drill HTTP_PORT=3999 POSTGRES_PASSWORD=x ./deploy/restore.sh <file>
# Env: BACKUP_PASSPHRASE_FILE (required) · COMPOSE_FILE · COMPOSE_ENV_FILE · RESTORE_CMD (override the restore command, used by tests)
set -Eeuo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
file="${1:?usage: restore.sh <backup.dump.gpg>}"; pass="${BACKUP_PASSPHRASE_FILE:?set BACKUP_PASSPHRASE_FILE}"
compose=(docker compose -f "${COMPOSE_FILE:-$here/docker-compose.yml}" ${COMPOSE_ENV_FILE:+--env-file "$COMPOSE_ENV_FILE"})
meta="${file%.gpg}.meta.json"
if [ -f "$meta" ]; then
  want="$(sed -n 's/.*"sha256":"\([0-9a-f]*\)".*/\1/p' "$meta")"
  [ "$want" = "$(sha256sum "$file" | cut -d' ' -f1)" ] || { echo "checksum mismatch: backup is corrupt or altered" >&2; exit 1; }
fi
if [ -n "${RESTORE_CMD:-}" ]; then restore=(bash -c "$RESTORE_CMD"); else
  "${compose[@]}" up -d db --wait
  "${compose[@]}" stop app >/dev/null 2>&1 || true
  "${compose[@]}" exec -T db psql -U schoolkick -d postgres -qc "drop database if exists schoolkick with (force)" -c "create database schoolkick owner schoolkick"
  restore=("${compose[@]}" exec -T db pg_restore -U schoolkick -d schoolkick --no-owner --exit-on-error)
fi
gpg --batch --quiet --decrypt --passphrase-file "$pass" "$file" | "${restore[@]}"
[ -n "${RESTORE_CMD:-}" ] || "${compose[@]}" up -d app --wait
echo "restore ok from $file"
