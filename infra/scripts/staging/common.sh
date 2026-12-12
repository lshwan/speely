#!/bin/bash
# Sourced by infra/scripts/staging.sh; settings and functions only.
# Every gcloud call of a staging run targets speely-staging through CLOUDSDK_CORE_PROJECT,
# whatever project the operator's gcloud config names. The one exception is the NS record that
# delegates the staging subdomain, which names the production project explicitly.

staging_project_id="speely-staging"
export CLOUDSDK_CORE_PROJECT="$staging_project_id"

# The speely.app zone (infra/dns.tf in project speely). Staging touches only its delegation record there.
production_project_id="speely"
production_dns_zone="speely"
production_domain="speely.app"

infra_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
repository_directory="$(cd "$infra_directory/.." && pwd)"
staging_directory="$repository_directory/.cache/staging-infra"
config_directory="$staging_directory/config"
state_file="$staging_directory/terraform.tfstate"
run_log="$staging_directory/run.log"
run_directory="$staging_directory/run"
ledger_database_file="$run_directory/ledger-database"
started_at_file="$run_directory/started-at"
planned_outages_file="$run_directory/planned-outages"
ios_stall_retries_file="$run_directory/ios-stall-retries"
release_candidate_file="$run_directory/release-candidate"
previous_release_image_file="$run_directory/previous-release-image"
previous_release_commit_file="$run_directory/previous-release-commit"
previous_app_sha256_file="$run_directory/previous-app-sha256"
# Holds the previous release's commit when the rehearsal skipped its Android app (upgrade.sh).
previous_android_skipped_file="$run_directory/previous-android-skipped"
# Holds the previous release's commit when the rehearsal skipped its iOS app (upgrade.sh).
previous_ios_skipped_file="$run_directory/previous-ios-skipped"
upgrade_accounts_file="$run_directory/upgrade-accounts.jsonl"
# The account the rehearsal seeded through the previous release's API, which the snapshot must hold (upgrade.sh).
previous_api_seed_email_file="$run_directory/previous-api-seed-email"
# Present when the phone step ran its cases on a phone that cannot fold (steps.sh), for the run's last line.
phone_one_shape_file="$run_directory/phone-one-shape"
# The previous release's sources and its Android build, outside the run directory down removes.
previous_release_build_directory="$staging_directory/previous-release"
# The rehearsal's case lists, in whichever tree drives the previous release.
upgrade_cases_module="tests/acceptance/upgrade-cases.ts"
staging_tfvars="$infra_directory/staging/staging.tfvars"

resend_keychain_service="speely-staging-resend-api-key"
typesafe_keychain_service="speely-staging-typesafe-api-key"
categorization_log_bucket="jev-categorization"
categorization_log_address="google_logging_project_bucket_config.jev_categorization"

server_unit_timeout_seconds=900
# A new managed certificate is issued after the delegation resolves: usually 10-30 minutes.
health_timeout_seconds=3600
poll_interval_seconds=15
# The previous release's npm ci and Android build; its native libraries alone can take most of it.
previous_release_build_timeout_seconds=2700
# The candidate's pull on the app VM before the switch restarts the server.
image_pull_timeout_seconds=900
destroy_retry_delay_seconds=30
# IAP at times fails to open a tunnel to a running VM (4047 'Failed to lookup instance'); it clears within a minute.
iap_connect_attempts=4
iap_connect_retry_delay_seconds=20
# A deletion Terraform reported complete can still show in a listing for a while; the leftover
# check lists a kind again up to this many times in all, this far apart, before it counts as left.
leftover_relist_limit=4
leftover_relist_delay_seconds=30

fail() {
  echo "staging: $*" >&2
  exit 1
}

# Terraform reads the operator's gcloud login, so a stale application-default login cannot stall a run.
use_gcloud_credentials() {
  GOOGLE_OAUTH_ACCESS_TOKEN="$(gcloud auth print-access-token)" || fail "gcloud is not logged in: gcloud auth login"
  export GOOGLE_OAUTH_ACCESS_TOKEN
}

# A fresh token per call: a run outlasts the hour one access token lives.
staging_terraform() {
  use_gcloud_credentials
  terraform -chdir="$config_directory" "$@"
}

# The production *.tf files and vm/ plus the staging overlay, in a directory production never loads.
assemble_staging_config() {
  local stray_overrides
  stray_overrides="$(find "$infra_directory" -maxdepth 1 \( -name '*_override.tf' -o -name '*_override.tf.json' \))"
  [ -z "$stray_overrides" ] || fail "override files in infra/ would also change production: $stray_overrides"

  mkdir -p "$config_directory" "$run_directory"
  # Keeps .terraform/ so init does not download the provider again.
  find "$config_directory" -maxdepth 1 -type f -name '*.tf' -delete
  rm -rf "$config_directory/vm"
  cp "$infra_directory"/*.tf "$infra_directory/.terraform.lock.hcl" "$config_directory/"
  cp -R "$infra_directory/vm" "$config_directory/vm"
  cp "$infra_directory"/staging/*.tf "$config_directory/"

  staging_terraform init -input=false -reconfigure -backend-config="path=$state_file" >/dev/null
}

current_ledger_database() {
  if [ -s "$ledger_database_file" ]; then cat "$ledger_database_file"; else echo sqlite; fi
}

load_terraform_variables() {
  local billing_account
  billing_account="$(gcloud billing projects describe "$staging_project_id" --format='value(billingAccountName)')"
  billing_account="${billing_account#billingAccounts/}"
  [ -n "$billing_account" ] || fail "$staging_project_id has no billing account"

  terraform_variables=(
    -var-file="$staging_tfvars"
    -var "project_id=$staging_project_id"
    -var "billing_account_id=$billing_account"
    -var "ledger_database=$(current_ledger_database)"
    # Production sets alert_email outside Git; staging creates its alert policies only when given one.
    -var "alert_email=${SPEELY_STAGING_ALERT_EMAIL:-}"
  )
}

# An expression as the staging configuration and state resolve it: a variable before anything
# exists, or a local value once its resources do.
staging_value() {
  echo "$1" | staging_terraform console "${terraform_variables[@]}" | tr -d '"'
}

staging_output() {
  staging_terraform output -raw "$1"
}

# Set once per run by prepare_staging_run, after the configuration is assembled.
staging_origin() {
  echo "https://$staging_domain"
}

# The domain straight from staging.tfvars, for what runs before the Terraform config is prepared or when it cannot be:
# the pre-create checks, and down's delegation removal and listing.
staging_domain_from_tfvars() {
  sed -n 's/^domain *= *"\(.*\)"$/\1/p' "$staging_tfvars"
}

# The NS record delegating the staging subdomain in the production zone; empty when absent.
staging_delegation_record() {
  gcloud dns record-sets list --project "$production_project_id" --zone "$production_dns_zone" \
    --name "${staging_domain}." --type NS --format='value(name)'
}

# gcloud logs this only when the IAP tunnel failed to open, before it forwarded any byte from ssh, so the
# remote command never started (RunReceiveLocalData in gcloud's iap_tunnel.py). A tunnel lost mid-session
# logs "while reconnecting" instead, and its command may have run.
# gcloud's SSH key setup runs before the tunnel and only adds a missing key (to the OS Login profile here,
# enable-oslogin=TRUE in infra/compute.tf and database.tf; to VM metadata without it), so a never-connected
# resend repeats no remote work.
iap_never_connected_pattern='Error during local connection to \[stdin\]: (Error while|Unexpected error while) connecting'

# Runs gcloud compute ssh or scp through IAP with stdin from the input file. Sent again only when the tunnel
# never connected: a command that started may have run, and backups, restores and migrations must not run twice.
staging_gcloud_over_iap() {
  local input_file="$1"
  shift
  local stderr_file status attempt=1
  stderr_file="$(mktemp)"
  while true; do
    status=0
    (
      set -o pipefail
      { gcloud compute "$@" <"$input_file" 2>&1 1>&3 | tee "$stderr_file" >&2; } 3>&1
    ) || status=$?
    if [ "$status" -ne 255 ] || [ "$attempt" -ge "$iap_connect_attempts" ] \
      || ! grep -qE "$iap_never_connected_pattern" "$stderr_file"; then
      rm -f "$stderr_file"
      return "$status"
    fi
    echo "staging: the IAP tunnel never connected, so gcloud compute $1 never started (attempt $attempt of" \
      "$iap_connect_attempts); sending it again in ${iap_connect_retry_delay_seconds}s" >&2
    attempt=$((attempt + 1))
    sleep "$iap_connect_retry_delay_seconds"
  done
}

staging_ssh() {
  staging_gcloud_over_iap /dev/null ssh "$(staging_output instance_name)" --zone "$(staging_output instance_zone)" \
    --tunnel-through-iap --quiet --command "$1"
}

# Runs a script from stdin as root on the app VM, so nothing is re-quoted through ssh. The script is kept in a
# file so a resend reads it whole.
staging_ssh_script() {
  local script_file status=0
  script_file="$(mktemp)"
  cat >"$script_file"
  staging_gcloud_over_iap "$script_file" ssh "$(staging_output instance_name)" \
    --zone "$(staging_output instance_zone)" --tunnel-through-iap --quiet --command "sudo bash -s -- $*" \
    || status=$?
  rm -f "$script_file"
  return "$status"
}

staging_database_ssh() {
  staging_gcloud_over_iap /dev/null ssh "$(staging_output database_instance_name)" \
    --zone "$(staging_output instance_zone)" --tunnel-through-iap --quiet --command "$1"
}

# Polls until the command succeeds, or fails with the description after the timeout.
wait_until() {
  local timeout_seconds="$1" description="$2"
  shift 2
  local deadline=$((SECONDS + timeout_seconds))
  until "$@" >/dev/null 2>&1; do
    [ "$SECONDS" -lt "$deadline" ] || fail "timed out after ${timeout_seconds}s waiting for $description"
    sleep "$poll_interval_seconds"
  done
}

# The load balancer answers 502/503 while a step keeps the server down on purpose; the logs step excuses
# its answers inside these windows and fails on any other 5xx. The EXIT trap closes a window a failing step left open.
begin_planned_outage() {
  planned_outage_started_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  trap end_planned_outage EXIT
}

end_planned_outage() {
  [ -n "${planned_outage_started_at:-}" ] || return 0
  echo "$planned_outage_started_at $(date -u +%Y-%m-%dT%H:%M:%SZ)" >>"$planned_outages_file"
  planned_outage_started_at=""
  trap - EXIT
}

staging_certificate_active() {
  [ "$(gcloud certificate-manager certificates describe "$(staging_value google_certificate_manager_certificate.apex.name)" \
    --format='value(managed.state)')" = ACTIVE ]
}

staging_health_answers() {
  curl -fsS --max-time 10 "$(staging_origin)/api/health" | grep -q '"ok":true'
}

backup_object_count() {
  { gcloud storage ls "gs://$(staging_output backup_bucket)/speely-*.backup" 2>/dev/null || true; } | grep -c . || true
}

# Starts the backup unit and waits for it; a failure shows its journal before failing the step.
run_backup_and_expect_upload() {
  local before after
  before="$(backup_object_count)"
  staging_ssh 'sudo systemctl start speely-backup.service' \
    || { staging_ssh 'sudo journalctl -u speely-backup -n 40 --no-pager' || true; fail "the backup unit failed"; }
  after="$(backup_object_count)"
  [ "$after" -gt "$before" ] || fail "the backup ran but no new backup reached gs://$(staging_output backup_bucket)"
  echo "backup uploaded ($before -> $after objects)"
}

# The staging tests and scripts read these; the run directory holds synthetic data only.
export_run_environment() {
  export SPEELY_STAGING_ORIGIN
  SPEELY_STAGING_ORIGIN="$(staging_origin)"
  export SPEELY_STAGING_RUN_DIRECTORY="$run_directory"
  export SPEELY_STAGING_PROJECT="$staging_project_id"
}

prepare_staging_run() {
  use_gcloud_credentials
  assemble_staging_config
  load_terraform_variables
  staging_domain="$(staging_value var.domain)"
  require_staging_subdomain
  staging_resource_name="$(staging_value local.name)"
  staging_region="$(staging_value var.region)"
  export_run_environment
}

# Slow to create and close to free, so down keeps them and the next up reuses them; down --all
# destroys them too (docs/process/environments.md). One "address import-id" line each.
kept_resources() {
  [ -n "${staging_resource_name:-}" ] || return 0
  local project="projects/$staging_project_id" name="$staging_resource_name"
  local global="$project/locations/global"
  printf '%s\n' \
    "google_dns_managed_zone.main $project/managedZones/$name" \
    "google_certificate_manager_dns_authorization.apex $global/dnsAuthorizations/$name-apex" \
    "google_dns_record_set.certificate_authorization $project/managedZones/$name/rrsets/_acme-challenge.$staging_domain./CNAME" \
    "google_certificate_manager_certificate.apex $global/certificates/$name-apex" \
    "google_certificate_manager_certificate_map.edge $global/certificateMaps/$name-edge" \
    "google_certificate_manager_certificate_map_entry.apex $global/certificateMaps/$name-edge/certificateMapEntries/$name-apex" \
    "google_artifact_registry_repository.server $project/locations/$staging_region/repositories/$name" \
    "google_secret_manager_secret.typesafe_api_key $project/secrets/typesafe-api-key" \
    "google_secret_manager_secret.resend_api_key $project/secrets/resend-api-key" \
    "google_secret_manager_secret.backup_key $project/secrets/backup-key" \
    "google_secret_manager_secret.database_password $project/secrets/database-password"
}

# The kept resources' names in one collection of their import ids (secrets, certificateMaps, …).
kept_names() {
  kept_resources | awk -v collection="$1" '{ count = split($2, part, "/"); if (part[count - 1] == collection) print part[count] }'
}

# A request refused because its API is disabled: nothing of that kind can exist in the project.
is_disabled_api_error() {
  grep -qE 'SERVICE_DISABLED|has not been used in project|it is disabled' <<<"$1"
}

# A kept resource missing from this checkout's state (another worktree's run kept it) is imported,
# so up reuses it instead of failing on a name that exists, and down --all destroys it.
adopt_kept_resources() {
  local address id output
  while read -r address id; do
    [ -z "$(staging_terraform state list "$address")" ] || continue
    if output="$(staging_terraform import -input=false "${terraform_variables[@]}" "$address" "$id" 2>&1 </dev/null)"; then
      echo "reusing the kept $address"
      continue
    fi
    # A disabled API means the resource was never created here: a cold up enables it in apply.
    grep -q 'Cannot import non-existent remote object' <<<"$output" || is_disabled_api_error "$output" \
      || fail "could not import the kept $address: $output"
  done < <(kept_resources)
}

# Runs a command with its stdout in captured_output and its stderr in captured_error, apart: gcloud
# writes status lines to stderr that must never read as listed items.
run_capturing() {
  local error_file status=0
  error_file="$(mktemp)"
  captured_output="$("$@" 2>"$error_file")" || status=$?
  captured_error="$(cat "$error_file")"
  rm -f "$error_file"
  return "$status"
}

live_secret_versions() {
  gcloud secrets versions list "$1" --project "$staging_project_id" --filter='state!=DESTROYED' \
    --format='value(name.basename())'
}

# Destroyed, not disabled: a disabled version is billed as an active one.
destroy_secret_version() {
  gcloud secrets versions destroy "$2" --secret "$1" --project "$staging_project_id" --quiet >/dev/null
}

# Up and down write this name into production's zone; the apex would take production offline.
require_staging_subdomain() {
  case "${staging_domain:-}" in
    ?*".$production_domain") ;;
    *) fail "the staging domain must be a subdomain of $production_domain, got: ${staging_domain:-nothing}" ;;
  esac
}

run_tsx() {
  (cd "$repository_directory" && npx tsx "$@")
}

# The JDK home android/gradlew runs on (scripts/build/android-build-jdk.ts); prints why and fails when none fits.
android_build_java_home() {
  run_tsx scripts/build/android-build-jdk-check.ts
}

# The run's last lines name a phone step that covered one shape, so it never reads as a run of both.
phone_one_shape_note() {
  [ -f "$phone_one_shape_file" ] || return 0
  echo "the phone cases ran in one shape (the test phone cannot fold): folded/unfolded layouts not covered"
}
