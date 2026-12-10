#!/bin/bash
# Sourced by infra/scripts/staging.sh: the test steps of a staging run, one per area of
# docs/process/environments.md (Scope of a staging test). Each can rerun on its own.

expect_text() {
  local description="$1" expected="$2" actual="$3"
  grep -qF -- "$expected" <<<"$actual" || fail "$description: expected \"$expected\", got: $actual"
}

# Whether curl's "<status> <redirect_url>" is a 301 to the HTTPS origin and path. Google's load
# balancer writes the default port out (https://host:443/path), which names the same target.
is_permanent_redirect_to() {
  local origin="$1" path="$2" answer="$3"
  [ "$answer" = "301 ${origin}${path}" ] || [ "$answer" = "301 ${origin}:443${path}" ]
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
  # The last start: the first one this boot ran the previous release, before the switch.
  started_record="$(staging_ssh 'sudo journalctl -u speely-server -b --no-pager -o cat | grep server.started | tail -n 1')"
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
  is_permanent_redirect_to "$origin" /api/health "$redirect" || fail "HTTP should redirect to HTTPS with 301, got: $redirect"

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

# The staging Resend key for the acceptance suites: the one the up step holds, or the operator's.
acceptance_resend_key() {
  if [ -n "${staging_resend_key:-}" ]; then
    echo "$staging_resend_key"
    return
  fi
  read_staging_key SPEELY_STAGING_RESEND_API_KEY staging_resend_key_from_environment \
    "$resend_keychain_service" "$1"
}

# The app-level acceptance suite against the staging URL (docs/process/environments.md). Its email
# cases read the mail staging sent back from Resend with the same full-access staging key, which
# reaches the suite only through that child's environment.
step_acceptance() {
  local origin resend_key
  origin="$(staging_origin)"
  resend_key="$(acceptance_resend_key "The acceptance suite reads staging's mail back with it; no case ran.")"
  (cd "$repository_directory" && SPEELY_ACCEPTANCE_BASE_URL="$origin" \
    SPEELY_ACCEPTANCE_RESEND_API_KEY="$resend_key" npm run test:acceptance)
}

# The acceptance suite's phone cases: a debug app built for the staging URL, installed on the test phone
# SPEELY_PHYSICAL_SERIAL names (attached by USB), then the cases: on a foldable, a full pass folded and another
# unfolded; on a phone that cannot fold, one pass in its only shape, said so in the output and the run's last
# line. A required step: only --without-phone skips it, and such a run is not an acceptance pass.
step_phone() {
  require_recorded_candidate_checkout "No phone case ran."
  rm -f "$phone_one_shape_file"
  if [ "${phone_cases:-required}" = skipped ]; then
    echo "phone: skipped by --without-phone; this run is NOT an acceptance pass"
    return 0
  fi
  [ -n "${SPEELY_PHYSICAL_SERIAL:-}" ] \
    || fail "SPEELY_PHYSICAL_SERIAL names no test phone. The phone cases are a required step of the acceptance run: attach the test phone by USB and set it to its serial. No phone case ran."
  local origin resend_key fold_support
  origin="$(staging_origin)"
  resend_key="$(acceptance_resend_key "The phone cases' accounts use staging's mail with it; no phone case ran.")"
  (
    cd "$repository_directory"
    SPEELY_ACCEPTANCE_BASE_URL="$origin" npm run acceptance:android-build
    npm run acceptance:android-install
  )
  fold_support="$(set_phone_shape fold-support)" \
    || fail "phone: could not read whether the test phone folds; no phone case ran"
  case "$fold_support" in
    foldable)
      (
        # An interrupted pass must still hand the fold back: an adb override outlives the run.
        trap 'exit 143' TERM
        trap 'exit 130' INT
        trap release_phone_shape EXIT
        run_phone_shapes "$origin" "$resend_key"
      )
      ;;
    one-shape) run_phone_one_shape "$origin" "$resend_key" ;;
    *) fail "phone: the shape tool answered \"$fold_support\", not foldable or one-shape; no phone case ran" ;;
  esac
}

# Every phone case once, on a phone whose device states hold no fold: nothing to confirm or hand back.
run_phone_one_shape() {
  local origin="$1" resend_key="$2"
  mkdir -p "$(dirname "$phone_one_shape_file")"
  : >"$phone_one_shape_file"
  echo "== phone: one pass; the test phone reports no folded and unfolded states, so folded/unfolded layouts are NOT covered by this run"
  (cd "$repository_directory" && SPEELY_ACCEPTANCE_BASE_URL="$origin" \
    SPEELY_ACCEPTANCE_RESEND_API_KEY="$resend_key" SPEELY_ACCEPTANCE_RUN_LABEL=one-shape \
    npm run test:acceptance:phone) \
    || fail "phone: the one-shape pass failed; its results are in reports/acceptance-phone-results-one-shape.json"
  echo "phone: every phone case passed in the phone's only shape; folded/unfolded layouts not covered"
}

# The step's EXIT trap: a fold left forced by adb fails the step, even after passes that passed.
release_phone_shape() {
  local exit_status=$?
  if ! set_phone_shape release; then
    echo "staging: phone: could not hand the fold back to the hinge; run set-phone-shape.ts release or restart the phone" >&2
    [ "$exit_status" -ne 0 ] || exit_status=1
  fi
  exit "$exit_status"
}

# Every phone case once folded and once unfolded, the phone confirmed in each shape before its pass.
run_phone_shapes() {
  local origin="$1" resend_key="$2" shape pass_status failed_shapes=""
  for shape in folded unfolded; do
    echo "== phone: the $shape pass"
    set_phone_shape ensure "$shape" \
      || fail "phone: the phone was not confirmed $shape, so the $shape pass did not run${failed_shapes:+ (and the${failed_shapes} pass failed)}"
    set +e
    (
      set -e
      run_phone_pass "$shape" "$origin" "$resend_key"
    )
    pass_status=$?
    set -e
    [ "$pass_status" -eq 0 ] || failed_shapes="$failed_shapes $shape"
  done
  [ -z "$failed_shapes" ] \
    || fail "phone: the${failed_shapes} pass failed; each shape's results are in reports/acceptance-phone-results-<shape>.json"
  echo "phone: every phone case passed folded and unfolded"
}

# The phone, its fold confirmed from what the display reports (scripts/device/android/set-phone-shape.ts).
set_phone_shape() {
  run_tsx scripts/device/android/set-phone-shape.ts "$@"
}

# One full pass of the phone cases, its report labelled with the shape, then the phone still in that shape.
run_phone_pass() {
  local shape="$1" origin="$2" resend_key="$3"
  (cd "$repository_directory" && SPEELY_ACCEPTANCE_BASE_URL="$origin" \
    SPEELY_ACCEPTANCE_RESEND_API_KEY="$resend_key" SPEELY_ACCEPTANCE_RUN_LABEL="$shape" \
    npm run test:acceptance:phone)
  set_phone_shape check "$shape"
}

# The acceptance suite's iOS cases: the candidate's iOS app built for the staging URL on a simulator of its
# own, then the cases. Required like the phone step, and not skipped by --without-phone: it needs no phone.
step_ios() {
  local origin resend_key stall_count
  require_recorded_candidate_checkout "No iOS case ran."
  origin="$(staging_origin)"
  resend_key="$(acceptance_resend_key "The iOS cases' accounts use staging's mail with it; no iOS case ran.")"
  mkdir -p "$(dirname "$ios_stall_retries_file")"
  rm -f "$ios_stall_retries_file"
  # The suite fails itself when more cases retried a stall than it allows, and writes the count for the last line.
  (cd "$repository_directory" && SPEELY_ACCEPTANCE_BASE_URL="$origin" \
    SPEELY_ACCEPTANCE_RESEND_API_KEY="$resend_key" \
    SPEELY_IOS_STALL_SUMMARY_FILE="$ios_stall_retries_file" npm run test:acceptance:ios)
  if [ ! -f "$ios_stall_retries_file" ]; then
    echo "ios: the suite passed but its stall-retry reporter wrote no count to SPEELY_IOS_STALL_SUMMARY_FILE" >&2
    return 1
  fi
  stall_count="$(cat "$ios_stall_retries_file")"
  echo "ios: $stall_count"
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
  # Cutover has just restarted the server, and a resume may start here: its requests need it up first.
  # The load balancer may still answer 5xx meanwhile, which the log check excuses only inside a window.
  begin_planned_outage
  wait_until "$server_unit_timeout_seconds" "health before categorizing" staging_health_answers
  end_planned_outage
  # The reboot step's reset drops categorization entries not yet flushed, so make fresh ones first.
  run_tsx scripts/operations/staging/categorize-staging-merchants.ts
  begin_planned_outage
  staging_ssh 'sudo systemctl restart speely-server.service'
  wait_until "$server_unit_timeout_seconds" "health after the restart" staging_health_answers
  end_planned_outage
  expect_release_candidate_after_restart "logs"
  # The previous release's own log.rejected records are reported apart; the candidate's still fail.
  local previous_release="" candidate_release=""
  if [ -s "$previous_release_commit_file" ] && [ -s "$release_candidate_file" ]; then
    previous_release="$(cat "$previous_release_commit_file")"
    candidate_release="$(release_commit_of "$(cat "$release_candidate_file")" "the release candidate" "The logs were not checked.")"
    [ "$previous_release" != "$candidate_release" ] || previous_release=""
  fi
  run_tsx scripts/operations/staging/check-staging-logs.ts \
    --since "$(cat "$started_at_file")" --region "$(staging_value var.region)" \
    --planned-outages "$planned_outages_file" \
    ${previous_release:+--previous-release "$previous_release" --candidate-release "$candidate_release"}
}

# Each acceptance case's records and whether its flow can be rebuilt from them (tests/acceptance/README.md).
# It reads Cloud Logging only, so it needs no VM. $1 is required or optional: whether no case results since the
# run started is a failure.
trace_acceptance_cases() {
  local previous_release="" candidate_release=""
  if [ -s "$previous_release_commit_file" ] && [ -s "$release_candidate_file" ]; then
    previous_release="$(cat "$previous_release_commit_file")"
    candidate_release="$(release_commit_of "$(cat "$release_candidate_file")" "the release candidate" "No case was traced.")"
    # A candidate built from the commit production runs is that release: every gap its server leaves is its own.
    [ "$previous_release" != "$candidate_release" ] || previous_release=""
  fi
  run_tsx scripts/operations/staging/acceptance-test-logs.ts \
    --since "$(cat "$started_at_file")" --production-project "$production_project_id" --results "$1" \
    ${previous_release:+--previous-release "$previous_release" --candidate-release "$candidate_release"}
}

# A restart pulls the release tag again: after a rerun of up it names the previous release, which would
# then run on the data the candidate migrated.
expect_release_candidate_after_restart() {
  local candidate
  candidate="$(cat "$release_candidate_file")" && [ -n "$candidate" ] \
    || fail "$1: no release candidate recorded in $release_candidate_file: run infra/scripts/staging.sh up first"
  expect_server_digest "$1: the server runs the recorded release candidate, or the checks from here would measure an older server on the candidate's data (a rerun of up after switch moves the release tag back); run infra/scripts/staging.sh down, then start again from up" \
    "$candidate"
}

# Reset the app VM; the service must come back with the ledger intact.
step_reboot() {
  local boot_before boot_after
  boot_before="$(staging_ssh 'cat /proc/sys/kernel/random/boot_id')"
  begin_planned_outage
  gcloud compute instances reset "$(staging_output instance_name)" --zone "$(staging_output instance_zone)" --quiet
  wait_until "$server_unit_timeout_seconds" "health after the reset" staging_health_answers
  end_planned_outage
  boot_after="$(staging_ssh 'cat /proc/sys/kernel/random/boot_id')"
  [ "$boot_before" != "$boot_after" ] || fail "the app VM did not reboot"
  expect_release_candidate_after_restart "reboot"
  run_tsx scripts/operations/staging/verify-staging-ledger.ts
  echo "reboot: the service came back and the ledger persisted"
}
