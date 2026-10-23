#!/bin/bash
# Sourced by infra/scripts/staging.sh: the test steps of a staging run, one per area of
# docs/process/environments.md (Scope of a staging test). Each can rerun on its own.

expect_text() {
  local description="$1" expected="$2" actual="$3"
  grep -qF -- "$expected" <<<"$actual" || fail "$description: expected \"$expected\", got: $actual"
}

server_image_digests() {
  staging_ssh_script <<'REMOTE'
source /etc/speely/host.env
docker image inspect "$SERVER_IMAGE" --format '{{join .RepoDigests " "}}'
REMOTE
}

# Provisioning from an empty project: first boot, secret fetch, the database VM's first init.
step_provision() {
  local units secret_names restarts schema_owner
  units="$(staging_ssh 'systemctl is-active speely-server.service speely-otel-collector.service speely-backup.timer speely-privacy-log.path' || true)"
  [ "$(grep -c '^active$' <<<"$units")" -eq 4 ] || fail "app VM units are not all active: $units"

  # Names only: the values never leave the VM.
  secret_names="$(staging_ssh 'sudo cut -d= -f1 /run/speely-server/secrets.env | sort | tr "\n" " "')"
  expect_text "secrets fetched on first boot" "SPEELY_MAIL_API_KEY TYPESAFE_API_KEY" "$secret_names"

  restarts="$(staging_ssh 'systemctl show -p NRestarts --value speely-server.service')"
  if [ "$restarts" != 0 ]; then
    staging_ssh 'sudo journalctl -u speely-server -b -n 40 --no-pager' || true
    fail "the server restarted $restarts times since boot; the first start should succeed"
  fi
  local started_record running_schema checkout_schema
  started_record="$(staging_ssh 'sudo journalctl -u speely-server -b --no-pager -o cat | grep -m1 server.started')"
  expect_text "server start-up record" '"event":"server.started"' "$started_record"
  # The restore checks compare a backup's schema with this checkout's migrations.
  running_schema="$(grep -o '"schemaVersion":[0-9]*' <<<"$started_record" | cut -d: -f2)"
  checkout_schema="$(run_tsx -e "import('./db/migrations.ts').then(m => console.log(m.schemaMigrations.at(-1)?.version ?? 0))")"
  [ "$running_schema" = "$checkout_schema" ] \
    || fail "the candidate runs schema ${running_schema:-unknown}, this checkout migrates to $checkout_schema: run staging.sh from the candidate's commit"

  local candidate_digest
  candidate_digest="$(cat "$release_candidate_file")"
  candidate_digest="${candidate_digest##*@}"
  expect_text "the server runs the release candidate" "$candidate_digest" "$(server_image_digests)"

  expect_text "database VM unit" active "$(staging_database_ssh 'systemctl is-active speely-database.service' || true)"
  schema_owner="$(staging_database_ssh "sudo docker exec -u postgres speely-database psql -d $(staging_value local.database_ledger) -tAc \"SELECT nspowner::regrole FROM pg_namespace WHERE nspname = '$(staging_value local.database_schema)'\"")"
  expect_text "the ledger schema the first init creates" "$(staging_value local.database_role)" "$schema_owner"
  echo "provision: first boot, secret fetch and the database's first init passed"
}

# The edge: DNS and the managed certificate, HTTPS through the load balancer, the redirect, security headers, the app and its worker.
step_edge() {
  local origin headers redirect worker
  origin="$(staging_origin)"
  expect_text "public DNS for $staging_domain" "$(staging_output load_balancer_ip)" \
    "$(dig +short "$staging_domain" A @8.8.8.8)"
  staging_certificate_active || fail "the managed certificate for $staging_domain is not ACTIVE"
  staging_health_answers || fail "$origin/api/health does not answer {\"ok\":true} over verified HTTPS"

  redirect="$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' "http://${staging_domain}/api/health")"
  [ "$redirect" = "301 ${origin}/api/health" ] || fail "HTTP should redirect to HTTPS with 301, got: $redirect"

  headers="$(curl -fsS -D - -o /dev/null "$origin/" | tr -d '\r' | tr '[:upper:]' '[:lower:]')"
  expect_text "HSTS" "strict-transport-security: max-age=" "$headers"
  expect_text "content security policy" "content-security-policy: default-src 'self'" "$headers"
  expect_text "MIME sniffing" "x-content-type-options: nosniff" "$headers"
  expect_text "framing" "frame-ancestors 'none'" "$headers"
  expect_text "referrer policy" "referrer-policy: no-referrer" "$headers"

  expect_text "web app" '<div id="root"></div>' "$(curl -fsS "$origin/")"
  worker="$(curl -fsS -D - -o /dev/null "$origin/speely-sw.js" | tr -d '\r' | tr '[:upper:]' '[:lower:]')"
  grep -q '^content-type: [a-z/-]*javascript' <<<"$worker" || fail "the service worker is not served as JavaScript: $worker"
  echo "edge: HTTPS, redirect, headers, web app, service worker and health passed"
}

# Synthetic data the later checks follow: an account, transactions, and categories from the real Jev.
step_seed() {
  run_tsx scripts/operations/staging/seed-staging-ledger.ts
}

# The app-level acceptance suite against the staging URL (docs/process/environments.md). Its email
# cases read the mail staging sent back from Resend with the same full-access staging key, which
# reaches the suite only through that child's environment.
step_acceptance() {
  local origin resend_key="${staging_resend_key:-}"
  origin="$(staging_origin)"
  if [ -z "$resend_key" ]; then
    resend_key="$(read_staging_key SPEELY_STAGING_RESEND_API_KEY staging_resend_key_from_environment \
      "$resend_keychain_service" "The acceptance suite reads staging's mail back with it; no case ran.")"
  fi
  (cd "$repository_directory" && SPEELY_ACCEPTANCE_BASE_URL="$origin" \
    SPEELY_ACCEPTANCE_RESEND_API_KEY="$resend_key" npm run test:acceptance)
}

# Backup, restore of that backup from the bucket with its contents checked, privacy-log upload.
step_operations() {
  run_backup_and_expect_upload
  run_tsx scripts/operations/staging/verify-staging-restore.ts --bucket "$(staging_output backup_bucket)"

  local before after
  before="$(privacy_log_object_count)"
  run_tsx scripts/operations/staging/delete-staging-account.ts
  wait_until 300 "a new privacy-log upload" privacy_log_grew "$before"
  after="$(privacy_log_object_count)"
  echo "operations: backup, restore and privacy-log upload passed ($before -> $after privacy-log objects)"
}

privacy_log_object_count() {
  { gcloud storage ls "gs://$(staging_output backup_bucket)/privacy-log/**" 2>/dev/null || true; } | grep -c . || true
}

privacy_log_grew() {
  [ "$(privacy_log_object_count)" -gt "$1" ]
}

# Staging Cloud Logging since the run started. A graceful restart first flushes the categorization
# log, which the server otherwise writes once a day.
step_logs() {
  # The reboot step's reset drops categorization entries not yet flushed, so make fresh ones first.
  run_tsx scripts/operations/staging/categorize-staging-merchants.ts
  staging_ssh 'sudo systemctl restart speely-server.service'
  wait_until "$server_unit_timeout_seconds" "health after the restart" staging_health_answers
  run_tsx scripts/operations/staging/check-staging-logs.ts \
    --since "$(cat "$started_at_file")" --region "$(staging_value var.region)"
}

# Reset the app VM; the service must come back with the ledger intact.
step_reboot() {
  local boot_before boot_after
  boot_before="$(staging_ssh 'cat /proc/sys/kernel/random/boot_id')"
  gcloud compute instances reset "$(staging_output instance_name)" --zone "$(staging_output instance_zone)" --quiet
  wait_until "$server_unit_timeout_seconds" "health after the reset" staging_health_answers
  boot_after="$(staging_ssh 'cat /proc/sys/kernel/random/boot_id')"
  [ "$boot_before" != "$boot_after" ] || fail "the app VM did not reboot"
  run_tsx scripts/operations/staging/verify-staging-ledger.ts
  echo "reboot: the service came back and the ledger persisted"
}
