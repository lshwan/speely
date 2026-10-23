#!/bin/bash
# Nightly: encrypted backup of the ledger with 7-day local rotation, then upload of the new files.
set -euo pipefail
source /etc/speely/host.env

secrets="${RUNTIME_DIRECTORY}/backup-secrets.env"
# shellcheck disable=SC2086 # BACKUP_SECRETS is a space-separated list of NAME=secret-id pairs.
bash /etc/speely/fetch-secrets.sh "$secrets" $BACKUP_SECRETS

# The SQLite file is backed up offline; the Postgres ledger is read over the private network,
# in one read-only snapshot, and copied into a SQLite file before it is sealed.
case "$LEDGER_DATABASE" in
  sqlite) network=none; rotate=(rotate "$LEDGER_FILE" /backups) ;;
  postgres) network=host; rotate=(rotate-postgres /backups) ;;
  *) echo "Unknown LEDGER_DATABASE $LEDGER_DATABASE" >&2; exit 1 ;;
esac

# Exit 2 means a backup was created but some old files were not prunable; upload, then fail.
# Any other failure, a failed copy included, publishes no archive, so nothing new is uploaded.
rotate_status=0
docker run --rm --network "$network" --read-only --tmpfs /tmp --user "${APP_UID}:${APP_UID}" \
  --env-file /etc/speely/ledger.env --env-file "$secrets" \
  -v "${DATA_MOUNT}/ledger:${LEDGER_DIRECTORY}" -v "${DATA_MOUNT}/backups:/backups" \
  "$SERVER_IMAGE" tsx scripts/operations/backup-retention.ts "${rotate[@]}" \
  || rotate_status=$?
rm -f "$secrets"

[ "$rotate_status" -eq 0 ] || [ "$rotate_status" -eq 2 ] || exit "$rotate_status"

token="$(curl -sf -H 'Metadata-Flavor: Google' \
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token' \
  | sed -n 's/.*"access_token" *: *"\([^"]*\)".*/\1/p')"
[ -n "$token" ] || { echo "No access token from the metadata server" >&2; exit 1; }

# Only files from the last 25 hours: older ones are already uploaded, and the bucket's
# lifecycle rule must not be undone by re-uploading a file it has expired.
upload_status=0
while IFS= read -r -d '' file; do
  name="$(basename "$file")"

  # ifGenerationMatch=0 creates the object only if it does not exist (needs no read access).
  http_status="$(curl -s -o /dev/null -w '%{http_code}' -X POST \
    -H "Authorization: Bearer $token" -H 'Content-Type: application/octet-stream' \
    --data-binary "@${file}" \
    "https://storage.googleapis.com/upload/storage/v1/b/${BACKUP_BUCKET}/o?uploadType=media&ifGenerationMatch=0&name=${name}")"

  case "$http_status" in
    200|412) ;;
    *) echo "Upload of $name failed with HTTP $http_status" >&2; upload_status=1 ;;
  esac
done < <(find "${DATA_MOUNT}/backups" -maxdepth 1 -type f -mmin -1500 \
  \( -name 'speely-*.backup' -o -name 'speely-*.backup.json' \) -print0)

[ "$upload_status" -eq 0 ] || exit "$upload_status"
exit "$rotate_status"
