#!/bin/bash
# Sourced by infra/scripts/staging.sh: the Postgres cutover rehearsal, run exactly as infra/README.md
# (원장을 Postgres로 옮기기) tells the operator, on the ledger the app step seeded.

# README 전환 3-4: run_tool with the operator env, removed whatever the copy does.
copy_ledger_to_postgres() {
  local database_url
  database_url="postgres://$(staging_value local.database_role)@$(staging_output database_address)/$(staging_value local.database_ledger)"
  staging_ssh_script "'$database_url'" "'$(staging_value local.database_schema)'" <<'REMOTE'
set -euo pipefail
source /etc/speely/host.env
bash /etc/speely/fetch-secrets.sh /run/speely-operator.env SPEELY_DATABASE_PASSWORD=database-password
trap 'rm -f /run/speely-operator.env' EXIT
docker run --rm --network host --read-only --tmpfs /tmp --user "$APP_UID:$APP_UID" \
  --env-file /run/speely-operator.env \
  -e SPEELY_DATABASE_URL="$1" -e SPEELY_DATABASE_SCHEMA="$2" \
  -v "$DATA_MOUNT/ledger:$LEDGER_DIRECTORY" "$SERVER_IMAGE" \
  tsx scripts/operations/copy-ledger-to-postgres.ts "$LEDGER_FILE"
REMOTE
}

# README 전환 5: the plan must hold only the app VM's in-place metadata update.
apply_postgres_switch() {
  local plan_file="$staging_directory/cutover.tfplan" changes
  echo postgres >"$ledger_database_file"
  load_terraform_variables
  staging_terraform plan -input=false -out="$plan_file" "${terraform_variables[@]}" >/dev/null
  changes="$(staging_terraform show -json "$plan_file" \
    | jq -r '.resource_changes[] | select(.change.actions != ["no-op"]) | "\(.address) \(.change.actions | join(","))"')"
  if [ "$changes" != "google_compute_instance.server update" ]; then
    rm -f "$plan_file"
    fail "the cutover plan should only update google_compute_instance.server in place, but holds: $changes"
  fi
  staging_terraform apply -input=false "$plan_file"
  rm -f "$plan_file"
}

reboot_app_vm() {
  local boot_before
  boot_before="$(staging_ssh 'cat /proc/sys/kernel/random/boot_id')"
  # The reboot drops the ssh session, so its exit status says nothing.
  staging_ssh 'sudo reboot' || true
  wait_until "$server_unit_timeout_seconds" "the app VM's reboot" app_vm_booted_since "$boot_before"
  wait_until "$server_unit_timeout_seconds" "health after the reboot" staging_health_answers
}

app_vm_booted_since() {
  local boot_now
  boot_now="$(staging_ssh 'cat /proc/sys/kernel/random/boot_id')" || return 1
  [ -n "$boot_now" ] && [ "$boot_now" != "$1" ]
}

step_cutover() {
  [ "$(current_ledger_database)" = sqlite ] \
    || fail "the ledger is already on Postgres; the rehearsal starts from SQLite (staging.sh down, then up)"

  begin_planned_outage
  staging_ssh 'sudo systemctl stop speely-backup.timer speely-server.service'
  echo "cutover: a last SQLite backup with the server stopped"
  run_backup_and_expect_upload
  copy_ledger_to_postgres
  apply_postgres_switch
  reboot_app_vm
  end_planned_outage
  expect_release_candidate_after_restart "cutover"

  expect_text "server start on Postgres" '"database":"postgres"' \
    "$(staging_ssh 'sudo journalctl -u speely-server -b --no-pager -o cat | grep -m1 server.started')"
  run_tsx scripts/operations/staging/verify-staging-ledger.ts
  echo "cutover: a rotate-postgres backup and its restore"
  run_backup_and_expect_upload
  run_tsx scripts/operations/staging/verify-staging-restore.ts --bucket "$(staging_output backup_bucket)"
  echo "cutover: the ledger moved to Postgres with the same data, and its backup restores"
}
