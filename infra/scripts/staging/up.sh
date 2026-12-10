#!/bin/bash
# Sourced by infra/scripts/staging.sh: `staging.sh up` provisions speely-staging, reusing the resources
# an earlier down kept, or from an empty project. The VMs are created last, once their secrets and
# server image exist, so the first boot fetches every secret and starts the server without a retry.

# What Terraform needs before its first plan; apis.tf enables the rest.
staging_bootstrap_apis=(
  cloudresourcemanager.googleapis.com serviceusage.googleapis.com storage.googleapis.com
  billingbudgets.googleapis.com cloudbilling.googleapis.com compute.googleapis.com
  monitoring.googleapis.com dns.googleapis.com
)

# Everything the app VM needs before it boots: secret slots, the image registry, the DNS zone.
first_stage_targets=(
  -target=google_dns_managed_zone.main
  -target=google_secret_manager_secret.typesafe_api_key
  -target=google_secret_manager_secret.resend_api_key
  -target=google_secret_manager_secret.backup_key
  -target=google_secret_manager_secret.database_password
  -target=google_artifact_registry_repository.server
)

# Each staging key comes from its environment variable, or else from the macOS Keychain; it is held
# in this shell only, never printed, written to a file or passed as an argument.
# copy names the shell variable staging.sh moved the environment variable into before unsetting it;
# consequence says what stopped for want of the key.
read_staging_key() {
  local variable="$1" copy="$2" keychain_service="$3" consequence="$4" key
  key="${!copy:-}"
  if [ -z "$key" ]; then
    key="$(security find-generic-password -s "$keychain_service" -w 2>/dev/null)" || key=""
  fi
  [ -n "$key" ] \
    || fail "no $variable: export it or store it in the macOS Keychain as $keychain_service (infra/README.md, 스테이징). $consequence"
  printf '%s' "$key"
}

# Kept in unexported shell variables, so no child inherits a key.
read_staging_keys() {
  [ -n "${staging_resend_key:-}" ] && [ -n "${staging_typesafe_key:-}" ] && return 0
  staging_resend_key="$(read_staging_key SPEELY_STAGING_RESEND_API_KEY staging_resend_key_from_environment "$resend_keychain_service" "Nothing was created.")"
  staging_typesafe_key="$(read_staging_key SPEELY_STAGING_TYPESAFE_API_KEY staging_typesafe_key_from_environment "$typesafe_keychain_service" "Nothing was created.")"
  unset staging_resend_key_from_environment staging_typesafe_key_from_environment
}

# A destroyed log bucket waits 7 days in DELETE_REQUESTED and blocks a new one of the same name.
# Undeleted, it is adopted by apply: the provider's create takes over an existing bucket. A state
# entry apply would replace (imported with project "projects/<id>", or tainted by a failed adopt)
# is dropped instead, since a replace deletes the bucket and the recreate then fails on it.
reuse_categorization_log_bucket() {
  local region lifecycle entry
  region="$(staging_value var.region)"
  lifecycle="$(gcloud logging buckets describe "$categorization_log_bucket" --location="$region" \
    --format='value(lifecycleState)' 2>/dev/null || true)"
  [ -n "$lifecycle" ] || return 0
  if [ "$lifecycle" = DELETE_REQUESTED ]; then
    gcloud logging buckets undelete "$categorization_log_bucket" --location="$region"
  fi
  [ -n "$(staging_terraform state list "$categorization_log_address")" ] || return 0
  entry="$(staging_terraform state show -no-color "$categorization_log_address")" || return 1
  if grep -q '^# .*: (tainted)$' <<<"$entry" || grep -qE '^ *project *= *"projects/' <<<"$entry"; then
    staging_terraform state rm "$categorization_log_address"
  fi
}

# The only change staging makes in the speely.app zone; down --all removes it.
delegate_staging_subdomain() {
  local name_servers record_command=create
  name_servers="$(gcloud dns managed-zones describe "$(staging_value google_dns_managed_zone.main.name)" \
    --format='value(nameServers)' | tr ';' ',')"
  [ -n "$name_servers" ] || fail "the staging DNS zone has no name servers"
  if [ -n "$(staging_delegation_record)" ]; then record_command=update; fi
  gcloud dns record-sets "$record_command" "${staging_domain}." --project "$production_project_id" \
    --zone "$production_dns_zone" --type NS --ttl 300 --rrdatas "$name_servers" >/dev/null
  echo "delegated $staging_domain to the staging zone"
}

secret_has_version() {
  [ -n "$(gcloud secrets versions list "$1" --project "$staging_project_id" --filter='state=ENABLED' \
    --limit=1 --format='value(name)')" ]
}

# Reads the value from stdin, so it never appears in an argument list. The new version becomes the
# secret's only one: the kept slot would otherwise collect a billed version per run.
replace_secret_version() {
  local secret="$1" added versions version
  gcloud secrets versions add "$secret" --project "$staging_project_id" --data-file=- >/dev/null
  added="$(gcloud secrets versions list "$secret" --project "$staging_project_id" --filter='state=ENABLED' \
    --sort-by=~createTime --limit=1 --format='value(name.basename())')"
  [ -n "$added" ] || fail "the $secret secret has no enabled version after adding one"
  versions="$(live_secret_versions "$secret")"
  for version in $versions; do
    [ "$version" = "$added" ] || destroy_secret_version "$secret" "$version"
  done
}

# A rerun of up keeps the backup key and database password the running VMs already use.
fill_staging_secrets() {
  printf '%s' "$staging_resend_key" | replace_secret_version resend-api-key
  printf '%s' "$staging_typesafe_key" | replace_secret_version typesafe-api-key
  # The acceptance step later reads staging's mail back with the Resend key: it stays, unexported.
  unset staging_typesafe_key
  secret_has_version backup-key || openssl rand -hex 32 | tr -d '\n' | replace_secret_version backup-key
  secret_has_version database-password \
    || openssl rand -hex 32 | tr -d '\n' | replace_secret_version database-password
  echo "secrets filled: the staging Resend and Typesafe keys, the backup key and database password"
}

# An image by digest, never rebuilt, as the release tag the VM runs: first the previous release, then at the
# switch the candidate, which production later receives as it is.
copy_server_image() {
  local source="$1" digest image release_tag copied_digest
  digest="${source##*@}"
  image="$(staging_value local.server_image)"
  release_tag="$(staging_value local.release_tag)"

  gcloud auth configure-docker "${source%%/*},${image%%/*}" --quiet
  # Without --prefer-index=false, buildx wraps a single image manifest in a new index, changing the digest.
  docker buildx imagetools create --prefer-index=false --tag "${image}:${release_tag}" "$source"
  copied_digest="$(gcloud artifacts docker images describe "${image}:${release_tag}" \
    --format='value(image_summary.digest)')"
  [ "$copied_digest" = "$digest" ] \
    || fail "the copy in staging has digest $copied_digest, not the source's $digest; the copy must keep the manifest unchanged"
  echo "${image}:${release_tag} is $source"
}

# The design model file production serves (infra/README.md, 8), from this checkout's .models/.
design_model_path() {
  local name
  name="$(run_tsx -e "import('./server/model/model-downloads.ts').then(m => console.log(m.modelFileName))")"
  echo "$repository_directory/.models/$name"
}

# Everything up needs from the operator, checked before anything is created.
check_up_inputs() {
  [[ "$1" =~ ^[a-z0-9.-]+/[^@[:space:]]+@sha256:[a-f0-9]{64}$ ]] \
    || fail "the release candidate must be an image by digest (REGISTRY/PATH@sha256:…), got: ${1:-nothing}"
  local model_path
  model_path="$(design_model_path)"
  [ -s "$model_path" ] \
    || fail "no design model at $model_path: staging serves it as production does (infra/README.md, 8). Nothing was created."
  read_staging_keys
}

# Installs the design model on the staging disk as production's runbook does: copied over IAP into
# an upload directory on the data disk (the VM's /tmp is a small tmpfs), then moved into models/
# only if its SHA-256 matches the local file's.
install_design_model() {
  local model_path name checksum upload_directory
  model_path="$(design_model_path)"
  name="$(basename "$model_path")"
  checksum="$(shasum -a 256 "$model_path" | cut -d' ' -f1)"
  upload_directory="$(staging_value local.data_mount)/model-upload"
  staging_ssh_script "$upload_directory" <<'REMOTE'
set -euo pipefail
install -d -m 0700 -o "$SUDO_USER" "$1"
REMOTE
  staging_gcloud_over_iap /dev/null scp --zone "$(staging_output instance_zone)" --tunnel-through-iap --quiet \
    "$model_path" "$(staging_output instance_name):$upload_directory/$name"
  staging_ssh_script "$upload_directory" "$name" "$checksum" <<'REMOTE'
set -euo pipefail
source /etc/speely/host.env
upload="$1" name="$2" expected="$3"
actual="$(sha256sum "$upload/$name" | cut -d' ' -f1)"
if [ "$actual" != "$expected" ]; then
  rm -r "$upload"
  echo "the copied design model has SHA-256 $actual, not $expected" >&2
  exit 1
fi
chown "$APP_UID:$APP_UID" "$upload/$name"
chmod 0644 "$upload/$name"
# A rename on the same disk: the server never sees a partly written model.
mv -f "$upload/$name" "$DATA_MOUNT/models/$name"
rmdir "$upload"
REMOTE
  echo "design model $name installed (sha256 $checksum)"
}

step_up() {
  local candidate="$1" up_started_at=$SECONDS
  check_up_inputs "$candidate"
  use_gcloud_credentials
  gcloud services enable --project "$staging_project_id" "${staging_bootstrap_apis[@]}"
  prepare_staging_run
  resolve_previous_release
  refuse_up_after_switch
  [ -s "$started_at_file" ] || date -u +%Y-%m-%dT%H:%M:%SZ >"$started_at_file"
  begin_planned_outage

  reuse_categorization_log_bucket
  adopt_kept_resources
  staging_terraform apply -input=false -auto-approve "${terraform_variables[@]}" "${first_stage_targets[@]}"
  delegate_staging_subdomain
  fill_staging_secrets
  # Staging first runs the previous release; the switch step moves it to the candidate.
  copy_server_image "$(cat "$previous_release_image_file")"
  echo "$candidate" >"$release_candidate_file"
  staging_terraform apply -input=false -auto-approve "${terraform_variables[@]}"

  local applied_after=$((SECONDS - up_started_at))
  echo "waiting for the managed certificate: a kept one is already active, a new one is issued once the delegation resolves (usually 10-30 minutes)"
  wait_until "$health_timeout_seconds" "the managed certificate" staging_certificate_active
  local certificate_after=$((SECONDS - up_started_at))
  wait_until "$health_timeout_seconds" "$(staging_origin)/api/health" staging_health_answers
  end_planned_outage
  install_design_model
  echo "staging is up at $(staging_origin), running the previous release, after $((SECONDS - up_started_at))s (applied ${applied_after}s, certificate active ${certificate_after}s)"
}
