#!/bin/bash
# Runs at every boot (COS resets /etc and iptables): opens Postgres to the app subnet only and
# mounts the database disk.
set -euo pipefail
source /etc/speely/host.env

database_rule=(-p tcp -s "$SERVER_SUBNET" -d "$DATABASE_ADDRESS" --dport "$DATABASE_PORT" -j ACCEPT)
iptables -w -C INPUT "${database_rule[@]}" 2>/dev/null || iptables -w -A INPUT "${database_rule[@]}"

# Postgres (host network) must not mint the VM's service-account token.
# Inserted first: COS's OUTPUT chain starts with a state ACCEPT that would match before an appended rule.
metadata_rule=(-d 169.254.169.254 -p tcp --dport 80 -m owner --uid-owner "$POSTGRES_UID" -j REJECT)
iptables -w -C OUTPUT "${metadata_rule[@]}" 2>/dev/null || iptables -w -I OUTPUT 1 "${metadata_rule[@]}"

device="/dev/disk/by-id/google-${DATA_DEVICE_NAME}"
[ -b "$device" ] || { echo "Data disk $device is not attached" >&2; exit 1; }

# Format only a never-used disk: no signature AND a first MiB of zeros. blkid also exits 2 when it
# cannot read the device, so a read error must never reach mkfs and wipe the database.
filesystem_status=0
blkid -p "$device" >/dev/null 2>&1 || filesystem_status=$?

if [ "$filesystem_status" -eq 2 ]; then
  refuse_format() { echo "$device has no filesystem but is not readable as blank; refusing to format" >&2; exit 1; }
  first_mib_bytes="$(head -c 1048576 "$device" | wc -c)" || refuse_format
  first_mib_nonzero_bytes="$(head -c 1048576 "$device" | tr -d '\0' | wc -c)" || refuse_format
  { [ "$first_mib_bytes" -eq 1048576 ] && [ "$first_mib_nonzero_bytes" -eq 0 ]; } || refuse_format

  mkfs.ext4 -m 0 -E lazy_itable_init=0,lazy_journal_init=0,discard "$device"
elif [ "$filesystem_status" -ne 0 ]; then
  echo "blkid failed on $device with status $filesystem_status" >&2
  exit 1
fi

mkdir -p "$DATA_MOUNT"
mountpoint -q "$DATA_MOUNT" || mount -o discard,defaults,nosuid,nodev "$device" "$DATA_MOUNT"

install -d -m 0700 -o "$POSTGRES_UID" -g "$POSTGRES_UID" "$DATA_MOUNT/postgres"
