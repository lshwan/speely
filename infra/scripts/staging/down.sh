#!/bin/bash
# Sourced by infra/scripts/staging.sh: `staging.sh down` destroys everything billable and keeps the
# resources kept_resources names, emptied of secret values; `staging.sh down --all` also destroys the
# kept resources and removes the delegation. Both fail while anything else is left in speely-staging.

remove_staging_delegation() {
  local record
  require_staging_subdomain
  record="$(staging_delegation_record)"
  [ -n "$record" ] || return 0
  gcloud dns record-sets delete "${staging_domain}." --project "$production_project_id" \
    --zone "$production_dns_zone" --type NS >/dev/null
  echo "removed the $staging_domain delegation from the speely.app zone"
}

# Without a listing of enabled APIs every block is listed, and a disabled API's listing fails loudly.
read_enabled_services() {
  enabled_services="$(gcloud services list --enabled --project "$staging_project_id" \
    --format='value(config.name)' 2>&1)" && return 0
  echo "could not list the enabled APIs: $enabled_services"
  leftovers_found=1
  enabled_services=unknown
}

service_enabled() {
  [ "$enabled_services" = unknown ] || grep -qx "$1" <<<"$enabled_services"
}

# The names a listing may show in this down: the kept ones of that collection, or none after --all.
allowed_names() {
  [ "$down_scope" = billable ] || return 0
  kept_names "$1"
}

# Lists a kind once: its stdout less the allowed names of the collection (or "-" for none) in
# found_leftovers; stderr is kept apart, so a gcloud status line never reads as a leftover.
list_leftovers_once() {
  local collection="$1" allowed
  shift
  found_leftovers=""
  run_capturing "$@" || return 1
  allowed="$(allowed_names "$collection")"
  found_leftovers="$(awk 'NR == FNR { allowed[$1] = 1; next } NF && !($1 in allowed)' \
    <(printf '%s\n' "$allowed") - <<<"$captured_output")"
}

# Prints what a listing found under a heading, after relisting within the check's shared budget;
# anything still found, or a listing that still fails, marks the check failed.
report_leftovers() {
  local kind="$1" collection="$2" listing_failed
  shift 2
  while :; do
    listing_failed=0
    if list_leftovers_once "$collection" "$@"; then
      [ -n "$found_leftovers" ] || return 0
    elif is_disabled_api_error "$captured_error"; then
      echo "no $kind: the API is disabled"
      return 0
    else
      listing_failed=1
    fi
    [ "$leftover_relists_left" -gt 0 ] || break
    leftover_relists_left=$((leftover_relists_left - 1))
    sleep "$leftover_relist_delay_seconds"
  done
  if [ "$listing_failed" -eq 1 ]; then
    echo "could not list $kind: $captured_error"
  else
    echo "left in $staging_project_id: $kind"
    sed 's/^/  /' <<<"$found_leftovers"
  fi
  leftovers_found=1
}

# A kept secret slot holds no value between runs.
report_kept_secret_values() {
  local secret
  for secret in $(allowed_names secrets); do
    report_leftovers "values of the kept secret $secret" - live_secret_versions_if_present "$secret"
  done
}

# Nothing for a slot that does not exist; any other failure fails, so a listing error never reads as empty.
live_secret_versions_if_present() {
  if run_capturing live_secret_versions "$1"; then
    [ -z "$captured_output" ] || printf '%s\n' "$captured_output"
    return 0
  fi
  grep -q NOT_FOUND <<<"$captured_error" && return 0
  echo "$captured_error" >&2
  return 1
}

router_nats() {
  local router region
  gcloud compute routers list --project "$staging_project_id" --format='value(name,region.basename())' \
    | while read -r router region; do
      gcloud compute routers nats list --router "$router" --region "$region" \
        --project "$staging_project_id" --format='value(name)'
    done
}

check_what_is_left() {
  local project=(--project "$staging_project_id")
  leftovers_found=0
  leftover_relists_left="$leftover_relist_limit"
  read_enabled_services

  if service_enabled compute.googleapis.com; then
    report_leftovers "instances" - gcloud compute instances list "${project[@]}" --format='value(name,zone.basename())'
    report_leftovers "disks" - gcloud compute disks list "${project[@]}" --format='value(name)'
    report_leftovers "snapshots" - gcloud compute snapshots list "${project[@]}" --format='value(name)'
    report_leftovers "images" - gcloud compute images list "${project[@]}" --no-standard-images --format='value(name)'
    report_leftovers "addresses" - gcloud compute addresses list "${project[@]}" --format='value(name,address)'
    report_leftovers "forwarding rules" - gcloud compute forwarding-rules list "${project[@]}" --format='value(name)'
    report_leftovers "HTTPS target proxies" - gcloud compute target-https-proxies list "${project[@]}" --format='value(name)'
    report_leftovers "HTTP target proxies" - gcloud compute target-http-proxies list "${project[@]}" --format='value(name)'
    report_leftovers "SSL policies" - gcloud compute ssl-policies list "${project[@]}" --format='value(name)'
    report_leftovers "instance groups" - gcloud compute instance-groups list "${project[@]}" --format='value(name,zone.basename())'
    report_leftovers "URL maps" - gcloud compute url-maps list "${project[@]}" --format='value(name)'
    report_leftovers "backend services" - gcloud compute backend-services list "${project[@]}" --format='value(name)'
    report_leftovers "health checks" - gcloud compute health-checks list "${project[@]}" --format='value(name)'
    report_leftovers "Cloud Routers" - gcloud compute routers list "${project[@]}" --format='value(name)'
    report_leftovers "Cloud NAT gateways" - router_nats
  else
    echo "no Compute Engine resources: compute.googleapis.com is disabled"
  fi
  report_leftovers "buckets" - gcloud storage buckets list "${project[@]}" --format='value(name)'
  if service_enabled secretmanager.googleapis.com; then
    report_leftovers "secrets" secrets gcloud secrets list "${project[@]}" --format='value(name.basename())'
    report_kept_secret_values
  else
    echo "no secrets: secretmanager.googleapis.com is disabled"
  fi
  if service_enabled artifactregistry.googleapis.com; then
    report_leftovers "Artifact Registry repositories" repositories gcloud artifacts repositories list "${project[@]}" --format='value(name.basename())'
  else
    echo "no Artifact Registry repositories: artifactregistry.googleapis.com is disabled"
  fi
  if service_enabled dns.googleapis.com; then
    report_leftovers "DNS zones" managedZones gcloud dns managed-zones list "${project[@]}" --format='value(name)'
  else
    echo "no DNS zones: dns.googleapis.com is disabled"
  fi
  if service_enabled certificatemanager.googleapis.com; then
    report_leftovers "certificates" certificates gcloud certificate-manager certificates list "${project[@]}" --format='value(name.basename())'
    report_leftovers "certificate maps" certificateMaps gcloud certificate-manager maps list "${project[@]}" --format='value(name.basename())'
    report_leftovers "DNS authorizations" dnsAuthorizations gcloud certificate-manager dns-authorizations list "${project[@]}" --format='value(name.basename())'
  else
    echo "no certificates, certificate maps or DNS authorizations: certificatemanager.googleapis.com is disabled"
  fi
  if [ -z "${staging_domain:-}" ]; then
    echo "could not list the delegation in the speely.app zone: the staging domain is unknown"
    leftovers_found=1
  elif [ "$down_scope" = all ]; then
    report_leftovers "the $staging_domain delegation in the speely.app zone" - staging_delegation_record
  fi
  if [ "$down_scope" = billable ] && [ -z "$(kept_resources)" ]; then
    echo "could not tell the kept resources apart: the staging configuration was not prepared"
    leftovers_found=1
  fi

  [ "$leftovers_found" -eq 0 ] || fail "resources are left in $staging_project_id (listed above)"
  case "$down_scope" in
    billable) echo "nothing but the kept resources is left in $staging_project_id" ;;
    all) echo "nothing is left in $staging_project_id" ;;
  esac
}

# Down keeps the slots and removes their values; up writes fresh ones. A failed listing of the
# enabled APIs fails the stage rather than skip it.
destroy_kept_secret_values() {
  local secret_manager secret versions version
  secret_manager="$(gcloud services list --enabled --project "$staging_project_id" \
    --filter=config.name=secretmanager.googleapis.com --format='value(config.name)')"
  [ -n "$secret_manager" ] || return 0
  for secret in $(kept_names secrets); do
    versions="$(live_secret_versions_if_present "$secret")"
    for version in $versions; do destroy_secret_version "$secret" "$version"; done
  done
}

kept_addresses() {
  kept_resources | cut -d' ' -f1
}

# Nothing when this checkout has no state yet: an up that stopped before its first apply.
billable_destroy_targets() {
  local state
  # Called inside $(…), where bash 3.2 drops errexit: the failure is returned by hand.
  state="$(staging_terraform state pull)" || return 1
  [ -n "$state" ] || return 0
  run_tsx scripts/operations/staging/print-destroy-targets.ts $(kept_addresses) <<<"$state"
}

destroy_with_retry() {
  staging_terraform destroy -input=false -auto-approve "${terraform_variables[@]}" "$@" && return 0
  echo "destroy failed; retrying once after ${destroy_retry_delay_seconds}s"
  sleep "$destroy_retry_delay_seconds"
  staging_terraform destroy -input=false -auto-approve "${terraform_variables[@]}" "$@"
}

destroy_billable_resources() {
  local targets target_options=() target
  targets="$(billable_destroy_targets)"
  [ -n "$targets" ] || return 0
  for target in $targets; do target_options+=("-target=$target"); done
  destroy_with_retry "${target_options[@]}"
}

destroy_all_resources() {
  local resources
  adopt_kept_resources
  resources="$(staging_terraform state list)"
  [ -n "$resources" ] || return 0
  destroy_with_retry
}

# Each stage runs whatever the one before it did, so one failure cannot skip the destroy or the listing.
run_down_stage() {
  local stage="$1" status
  shift
  set +e
  (
    set -e
    "$@"
  )
  status=$?
  set -e
  [ "$status" -eq 0 ] && return 0
  echo "down: $stage failed (exit $status)"
  failed_down_stages="$failed_down_stages $stage;"
}

# The delegation removal and the listing need only gcloud and the domain, so they still run when the
# Terraform config cannot be prepared.
staging_domain_from_tfvars() {
  sed -n 's/^domain *= *"\(.*\)"$/\1/p' "$staging_tfvars"
}

# Runs as a recorded stage; hands the variables down needs back on descriptor 3.
prepare_down() {
  prepare_staging_run
  declare -p staging_domain staging_resource_name staging_region terraform_variables >&3
}

down_scope_argument() {
  case "${1:-}" in
    '') echo billable ;;
    --all) echo all ;;
    *) fail "Usage: infra/scripts/staging.sh down [--all]" ;;
  esac
}

step_down() {
  local prepared_variables="$staging_directory/down-variables"
  down_scope="$(down_scope_argument "${1:-}")"
  failed_down_stages=""
  mkdir -p "$staging_directory"
  run_down_stage "preparation" prepare_down 3>"$prepared_variables"
  if [ -z "$failed_down_stages" ]; then
    # shellcheck source=/dev/null
    source "$prepared_variables"
    [ "$down_scope" = billable ] || run_down_stage "delegation removal" remove_staging_delegation
    local failures_before_destroy="$failed_down_stages"
    case "$down_scope" in
      billable)
        run_down_stage "secret value removal" destroy_kept_secret_values
        run_down_stage "terraform destroy" destroy_billable_resources
        ;;
      all) run_down_stage "terraform destroy" destroy_all_resources ;;
    esac
    # Kept after a failed destroy: a rerun of down and the operator need the run's records.
    [ "$failed_down_stages" != "$failures_before_destroy" ] || rm -rf "$run_directory"
  else
    staging_domain="$(staging_domain_from_tfvars)"
    if [ "$down_scope" = all ]; then
      echo "down: skipped the destroy; removing the delegation and listing what is left"
      run_down_stage "delegation removal" remove_staging_delegation
    else
      echo "down: skipped the destroy; listing what is left"
    fi
  fi
  rm -f "$prepared_variables"
  run_down_stage "leftover listing" check_what_is_left
  [ -z "$failed_down_stages" ] || fail "down failed at:$failed_down_stages"
}
