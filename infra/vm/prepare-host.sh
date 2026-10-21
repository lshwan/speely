#!/bin/bash
# Runs at every boot (COS resets /etc and iptables): opens the server port to the load balancer's
# front ends (and 80/443 to Caddy during the edge cutover) and mounts the ledger disk.
set -euo pipefail
source /etc/speely/host.env

for port in $PUBLIC_WEB_PORTS; do
  iptables -w -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null || iptables -w -A INPUT -p tcp --dport "$port" -j ACCEPT
done

for source_range in $LOAD_BALANCER_RANGES; do
  load_balancer_rule=(-p tcp -s "$source_range" --dport "$SERVER_PORT" -j ACCEPT)
  iptables -w -C INPUT "${load_balancer_rule[@]}" 2>/dev/null || iptables -w -A INPUT "${load_balancer_rule[@]}"
done

# The app's uid (server container, host network) must not mint the VM's service-account token.
# Only the metadata HTTP port: 169.254.169.254 is also the VM's DNS resolver, which the server needs.
# Inserted first: COS's OUTPUT chain starts with a state ACCEPT that would match before an appended rule.
metadata_rule=(-d 169.254.169.254 -p tcp --dport 80 -m owner --uid-owner "$APP_UID" -j REJECT)
iptables -w -C OUTPUT "${metadata_rule[@]}" 2>/dev/null || iptables -w -I OUTPUT 1 "${metadata_rule[@]}"

device="/dev/disk/by-id/google-${DATA_DEVICE_NAME}"
[ -b "$device" ] || { echo "Data disk $device is not attached" >&2; exit 1; }

# Format only a never-used disk: no signature AND a first MiB of zeros. blkid also exits 2 when it
# cannot read the device, so a read error must never reach mkfs and wipe the ledger.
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

install -d -m 0700 -o "$APP_UID" -g "$APP_UID" "$DATA_MOUNT/ledger" "$DATA_MOUNT/backups" "$DATA_MOUNT/privacy-log"
install -d -m 0755 -o "$APP_UID" -g "$APP_UID" "$DATA_MOUNT/models"
if [ -n "$PUBLIC_WEB_PORTS" ]; then install -d -m 0700 "$DATA_MOUNT/caddy"; fi
