#!/usr/bin/env bash
# Restore a backup into a disposable project and check the records that matter. Prints PASS/FAIL; leaves production untouched.
#   BACKUP_PASSPHRASE_FILE=... ./deploy/restore-drill.sh /path/schoolkick-<stamp>.dump.gpg
set -Eeuo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export COMPOSE_PROJECT_NAME="schoolkick-drill-$$" HTTP_PORT="${DRILL_PORT:-39847}" BIND_ADDRESS=127.0.0.1 POSTGRES_PASSWORD="drill-$RANDOM$RANDOM"
compose=(docker compose -f "${COMPOSE_FILE:-$here/docker-compose.yml}")
cleanup() { "${compose[@]}" down -v >/dev/null 2>&1 || true; }; trap cleanup EXIT
start=$(date +%s)
"$here/restore.sh" "${1:?usage: restore-drill.sh <backup.dump.gpg>}"
sql() { "${compose[@]}" exec -T db psql -U schoolkick -d schoolkick -Atc "$1"; }
fail=0; check() { if [ "$2" = ok ]; then echo "PASS $1"; else echo "FAIL $1"; fail=1; fi; }
echo "attendance events: $(sql 'select count(*) from attendance_events')"; echo "payments: $(sql 'select count(*) from payments')"; echo "receipts: $(sql 'select count(*) from receipts')"
[ "$(sql "select count(*) from pg_trigger where tgname='attendance_append_only'")" = 1 ] && check "attendance history stays append-only" ok || check "attendance history stays append-only" no
[ "$(sql "select count(*) from payments p where p.status='settled' and not exists (select 1 from receipts r where r.payment_id=p.id)")" = 0 ] && check "every settled payment has a receipt" ok || check "every settled payment has a receipt" no
curl -fsS "http://127.0.0.1:$HTTP_PORT/readyz" >/dev/null && check "app serves requests on the restored data" ok || check "app serves requests on the restored data" no
echo "restore time: $(( $(date +%s) - start ))s (record this as your measured RTO)"
exit $fail
