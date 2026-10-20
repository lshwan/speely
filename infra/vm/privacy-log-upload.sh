#!/bin/bash
# Copies new privacy-log entries (account deletions, consent withdrawals) to the backup bucket,
# whose lifecycle rule expires them together with the backups they protect against.
set -euo pipefail
source /etc/speely/host.env

token="$(curl -sf -H 'Metadata-Flavor: Google' \
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token' \
  | sed -n 's/.*"access_token" *: *"\([^"]*\)".*/\1/p')"
[ -n "$token" ] || { echo "No access token from the metadata server" >&2; exit 1; }

# Entries written less than 6 days ago, by the time in their name (not mtime): retries survive a
# long outage, an entry never outlives 13 days in total, and an expired object is never re-created.
retry_window_ms=$((6 * 86400 * 1000))
now_ms=$(( $(date +%s) * 1000 ))
upload_status=0
while IFS= read -r -d '' file; do
  name="$(basename "$file")"
  [ $((now_ms - ${name%%-*})) -lt "$retry_window_ms" ] || continue

  # ifGenerationMatch=0 creates the object only if it does not exist (needs no read access).
  http_status="$(curl -s -o /dev/null -w '%{http_code}' -X POST \
    -H "Authorization: Bearer $token" -H 'Content-Type: application/json' \
    --data-binary "@${file}" \
    "https://storage.googleapis.com/upload/storage/v1/b/${BACKUP_BUCKET}/o?uploadType=media&ifGenerationMatch=0&name=privacy-log%2F${name}")"

  case "$http_status" in
    200|412) ;;
    *) echo "Upload of privacy-log entry $name failed with HTTP $http_status" >&2; upload_status=1 ;;
  esac
done < <(find "${DATA_MOUNT}/privacy-log" -maxdepth 1 -type f -name '[0-9]*-*.json' -print0)

exit "$upload_status"
