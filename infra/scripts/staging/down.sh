#!/bin/bash
# Sourced by infra/scripts/staging.sh: `staging.sh down` removes the delegation, destroys every
# staging resource and fails while anything billable is left in speely-staging.

remove_staging_delegation() {
  [ -n "$(staging_delegation_record)" ] || return 0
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

# Prints what a listing found under a heading; any finding, or a failed listing, marks the check failed.
report_leftovers() {
  local kind="$1" listing
  shift
  if ! listing="$("$@" 2>&1)"; then
    echo "could not list $kind: $listing"
    leftovers_found=1
    return
  fi
  [ -n "$listing" ] || return 0
  echo "left in $staging_project_id: $kind"
  sed 's/^/  /' <<<"$listing"
  leftovers_found=1
}

check_nothing_billable_left() {
  local project=(--project "$staging_project_id")
  leftovers_found=0
  read_enabled_services

  if service_enabled compute.googleapis.com; then
    report_leftovers "instances" gcloud compute instances list "${project[@]}" --format='value(name,zone.basename())'
    report_leftovers "disks" gcloud compute disks list "${project[@]}" --format='value(name)'
    report_leftovers "snapshots" gcloud compute snapshots list "${project[@]}" --format='value(name)'
    report_leftovers "images" gcloud compute images list "${project[@]}" --no-standard-images --format='value(name)'
    report_leftovers "addresses" gcloud compute addresses list "${project[@]}" --format='value(name,address)'
    report_leftovers "forwarding rules" gcloud compute forwarding-rules list "${project[@]}" --format='value(name)'
    report_leftovers "Cloud NAT routers" gcloud compute routers list "${project[@]}" --format='value(name)'
  fi
  report_leftovers "buckets" gcloud storage buckets list "${project[@]}" --format='value(name)'
  if service_enabled secretmanager.googleapis.com; then
    report_leftovers "secrets" gcloud secrets list "${project[@]}" --format='value(name)'
  fi
  if service_enabled artifactregistry.googleapis.com; then
    report_leftovers "Artifact Registry repositories" gcloud artifacts repositories list "${project[@]}" --format='value(name)'
  fi
  if service_enabled dns.googleapis.com; then
    report_leftovers "DNS zones" gcloud dns managed-zones list "${project[@]}" --format='value(name)'
  fi
  report_leftovers "the $staging_domain delegation in the speely.app zone" staging_delegation_record

  [ "$leftovers_found" -eq 0 ] || fail "billable resources are left in $staging_project_id (listed above)"
  echo "nothing billable is left in $staging_project_id"
}

destroy_staging_resources() {
  [ -n "$(staging_terraform state list)" ] || return 0
  staging_terraform destroy -input=false -auto-approve "${terraform_variables[@]}" && return 0
  echo "destroy failed; retrying once after ${destroy_retry_delay_seconds}s"
  sleep "$destroy_retry_delay_seconds"
  staging_terraform destroy -input=false -auto-approve "${terraform_variables[@]}"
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

step_down() {
  failed_down_stages=""
  prepare_staging_run
  run_down_stage "delegation removal" remove_staging_delegation
  run_down_stage "terraform destroy" destroy_staging_resources
  rm -rf "$run_directory"
  run_down_stage "leftover listing" check_nothing_billable_left
  [ -z "$failed_down_stages" ] || fail "down failed at:$failed_down_stages"
}
