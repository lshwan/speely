#!/bin/bash
# Sourced by infra/scripts/staging.sh: the upgrade rehearsal (docs/process/environments.md, "The upgrade is
# rehearsed"). Up stands staging up on the image production runs now; the previous release's web app, its
# installed Android app and its iOS app on the simulator seed it; the switch then moves staging to the candidate as
# a deploy moves production.

# A Playwright --grep matching the cases by their ids, e.g. \[(W04|W05)\].
case_pattern() {
  local IFS='|'
  echo "\\[($*)\\]"
}

# The SPEELY_RELEASE build argument infra/scripts/deploy.sh stamps into the image, from its config.
# An image with attestations is an index: its linux/amd64 image is the server.
release_from_image_config='(if has("config") then . else (.["linux/amd64"] // {}) end)
  | (.config.Env // [])[] | select(startswith("SPEELY_RELEASE=")) | ltrimstr("SPEELY_RELEASE=")'

# The image production runs: infra/locals.tf's server_image rebuilt for the production project (its repository
# is registry.tf's local.name; keep the two in step), at release_tag. Read only: production's registry is never
# written to.
production_release_image() {
  local image release_tag digest
  image="$(staging_value "\"\${local.registry_host}/$production_project_id/\${local.name}/server\"")"
  release_tag="$(staging_value local.release_tag)"
  digest="$(gcloud artifacts docker images describe "$image:$release_tag" \
    --project "$production_project_id" --format='value(image_summary.digest)')"
  [[ "$digest" =~ ^sha256:[a-f0-9]{64}$ ]] \
    || fail "could not read the digest production runs ($image:$release_tag), got: ${digest:-nothing}. Nothing was created."
  echo "$image@$digest"
}

# The commit an image was built from, which must exist in this checkout; the second argument names the image,
# the third says what a refusal leaves undone.
# Production is promoted from main and candidates come from dev, so the commit need not be an ancestor of
# this checkout; it only has to exist here (for the previous release, for git archive).
release_commit_of() {
  local image="$1" role="$2" consequence="$3" release commit
  gcloud auth configure-docker "${image%%/*}" --quiet >&2
  release="$(docker buildx imagetools inspect "$image" --format '{{json .Image}}' \
    | jq -r "$release_from_image_config")"
  [[ "$release" =~ ^[0-9a-f]{7,40}$ ]] \
    || fail "$role $image records no git revision in SPEELY_RELEASE (got: ${release:-nothing}), so its commit is unknown. $consequence"
  commit="$(git -C "$repository_directory" rev-parse --verify --quiet "$release^{commit}")" \
    || { git -C "$repository_directory" fetch --quiet origin >&2 \
      && commit="$(git -C "$repository_directory" rev-parse --verify --quiet "$release^{commit}")"; } \
    || fail "$role's commit $release is not in this checkout, even after git fetch origin. $consequence"
  echo "$commit"
}

# The phone and iOS app builds come from this checkout, so it must be exactly the candidate's commit with a clean
# tree, by the suite records' rule. The second argument says what a refusal leaves undone.
require_candidate_checkout() {
  local image="$1" consequence="$2" commit
  commit="$(release_commit_of "$image" "the release candidate" "$consequence")"
  run_tsx scripts/operations/staging/check-candidate-checkout.ts "$commit" \
    || fail "the phone and iOS app builds come from this checkout, so it must be a clean checkout of $commit, the commit the release candidate $image was built from. Run from one (e.g. git worktree add --detach <path> $commit). $consequence"
}

# The candidate a step's app build must match, recorded by up.
require_recorded_candidate_checkout() {
  local consequence="$1" candidate
  candidate="$(cat "$release_candidate_file" 2>/dev/null)" && [ -n "$candidate" ] \
    || fail "no release candidate recorded in $release_candidate_file: run infra/scripts/staging.sh up first. $consequence"
  require_candidate_checkout "$candidate" "$consequence"
}

# A rerun of up after the switch would move the release tag back to the previous release, under the data the
# candidate migrated. No app VM (a first up, or one down destroyed) means nothing has switched; a VM that does
# not answer stops up, since it may run the candidate.
refuse_up_after_switch() {
  local candidate instance=""
  [ -s "$release_candidate_file" ] || return 0
  candidate="$(cat "$release_candidate_file")"
  if [ -s "$previous_release_image_file" ] \
    && [ "$(cut -d@ -f2 <"$previous_release_image_file")" = "${candidate##*@}" ]; then
    return 0
  fi
  if ! instance="$(staging_output instance_name)"; then
    echo "up: terraform names no app VM, so staging has not switched to the candidate"
    return 0
  fi
  local listed digests
  listed="$(gcloud compute instances list --project "$staging_project_id" --filter="name=$instance" \
    --format='value(name)')" \
    || fail "could not list staging's instances, so up cannot tell whether $instance runs the candidate. Nothing was changed on staging: run up again once gcloud answers."
  [ -n "$listed" ] || return 0
  digests="$(server_image_digests)" \
    || fail "could not ask the app VM $instance which release it runs, so up cannot tell whether staging has switched to the candidate. Nothing was changed on staging: run up again once it answers, or down first."
  if grep -qF -- "${candidate##*@}" <<<"$digests"; then
    fail "the app VM already runs the recorded release candidate $candidate: staging has switched, and up would put the previous release back on the candidate's data. Run infra/scripts/staging.sh down, then start again from up (or, after down and up, resume with check --from previous). Nothing was changed on staging."
  fi
}

# Before anything is created: the previous release, recorded for every later step.
resolve_previous_release() {
  local image commit
  image="$(production_release_image)"
  commit="$(release_commit_of "$image" "the previous release" "Nothing was created.")"
  mkdir -p "$run_directory"
  echo "$image" >"$previous_release_image_file"
  echo "$commit" >"$previous_release_commit_file"
  echo "the previous release is $commit, running in production as $image"
}

previous_release_commit() {
  [ -s "$previous_release_commit_file" ] || fail "no previous release recorded: run infra/scripts/staging.sh up first"
  cat "$previous_release_commit_file"
}

previous_release_tree() {
  echo "$previous_release_build_directory/$(previous_release_commit)"
}

# The previous release's sources, with their own dependencies, for its app builds and its acceptance specs.
prepare_previous_release_tree() {
  local commit tree kept_libraries
  commit="$(previous_release_commit)"
  tree="$(previous_release_tree)"
  kept_libraries="$staging_directory/previous-release-native-android-ready"
  rm -rf "$kept_libraries"
  if [ -f "$tree/.cache/native-android-ready/manifest.json" ]; then
    mv "$tree/.cache/native-android-ready" "$kept_libraries"
  fi
  rm -rf "$previous_release_build_directory"
  mkdir -p "$tree/.cache"
  git -C "$repository_directory" archive --format=tar "$commit" | tar -x -C "$tree"
  carry_native_android_libraries "$tree" "$kept_libraries"
  rm -rf "$kept_libraries"
  if [ -f "$repository_directory/android/local.properties" ]; then
    cp "$repository_directory/android/local.properties" "$tree/android/"
  fi
  (cd "$tree" && run_within "$previous_release_build_timeout_seconds" "the previous release's npm ci" npm ci)
  echo "prepared the previous release's sources ($commit)"
}

# The patched Android libraries the previous release's native preparation starts from: the ones an earlier
# preparation of the same commit left, else this checkout's. Only the verified outputs (manifest and libraries)
# are carried, and only while they verify against the previous release's own inputs, so that its preparation
# either reuses them or rebuilds from an empty directory. The build directories stay behind, since their CMake
# caches name the checkout they were made in.
carry_native_android_libraries() {
  local tree="$1" kept_libraries="$2" libraries
  libraries="$repository_directory/.cache/native-android-ready"
  if [ -f "$kept_libraries/manifest.json" ]; then
    libraries="$kept_libraries"
  fi
  if [ ! -f "$libraries/manifest.json" ] || [ ! -d "$libraries/jni" ]; then
    echo "the previous release prepares its own native Android libraries: none to carry"
    return
  fi
  mkdir -p "$tree/.cache/native-android-ready"
  cp "$libraries/manifest.json" "$tree/.cache/native-android-ready/"
  cp -R "$libraries/jni" "$tree/.cache/native-android-ready/"
  if previous_release_native_android_libraries_verify "$tree"; then
    echo "carried native Android libraries from $libraries"
    return
  fi
  # A rebuild over the carried directory would keep files the previous release does not expect and fail its verify.
  rm -rf "$tree/.cache/native-android-ready"
  echo "the native Android libraries in $libraries do not verify against the previous release's inputs: it rebuilds them"
}

# Whether the carried libraries pass the previous release's own check, run in its tree.
previous_release_native_android_libraries_verify() (
  cd "$1"
  [ -f scripts/build/verify-native-android-ready.py ] || return 0
  python3 scripts/build/verify-native-android-ready.py >/dev/null
)

require_previous_release_tree() {
  [ -d "$(previous_release_tree)/node_modules" ] \
    || fail "the previous release's sources are not prepared: run the rehearsal again from previous"
}

previous_release_has_own_specs() {
  [ -f "$(previous_release_tree)/$upgrade_cases_module" ]
}

# The tree whose case list names the iOS cases the previous release's own iOS specs run: that release's, once its
# list holds them, else the candidate's. A list that cannot be read fails.
ios_cases_tree() {
  local listed tree
  tree="$(previous_release_tree)"
  listed="$(cd "$tree" && npx tsx -e "import('./$upgrade_cases_module').then(m => console.log('iosSeedCases' in m && 'iosPreviousAppCases' in m ? 'listed' : 'unlisted'))")" \
    || fail "could not read the previous release's $upgrade_cases_module"
  if [ "$listed" = listed ]; then
    echo "$tree"
    return
  fi
  echo "upgrade rehearsal: the previous release's $upgrade_cases_module lists no iOS cases, so the candidate's iOS case list picks which of its own iOS specs run" >&2
  echo "$repository_directory"
}

# The longest one iOS case of the previous release may run: its own specs' Playwright timeout.
previous_ios_case_timeout_seconds() {
  (cd "$(previous_release_tree)" \
    && npx tsx -e "import('./tests/acceptance/helpers/ios-settings.ts').then(m => console.log(Math.ceil(m.iosCaseTimeoutMs / 1000)))")
}

# One iOS case list run by the previous release's own iOS specs, bounded: its global setup builds the app from a
# fresh tree, and a hung build would keep staging up. The limit is the build's plus each listed case's own
# timeout. A run stopped before its teardown leaves the acceptance simulator booted, so any failure erases it.
run_previous_ios_cases() {
  local list="$1" label="$2" kept_accounts="$3" lists_tree case_count case_timeout_seconds timeout_seconds status
  lists_tree="$(ios_cases_tree)"
  case_count="$(upgrade_cases "$lists_tree" "$list" | wc -w | tr -d ' ')" \
    || fail "could not read $list from $lists_tree/$upgrade_cases_module"
  case_timeout_seconds="$(previous_ios_case_timeout_seconds)" \
    || fail "could not read the previous release's iOS case timeout"
  timeout_seconds=$((previous_release_build_timeout_seconds + case_count * case_timeout_seconds))
  set +e
  (
    set -e
    run_within "$timeout_seconds" "the previous release's iOS $label run" \
      run_acceptance_cases "$(previous_release_tree)" "$list" test:acceptance:ios ios "$label" \
      "$kept_accounts" "$lists_tree"
  )
  status=$?
  set -e
  [ "$status" -eq 0 ] && return 0
  run_tsx scripts/device/ios/release-acceptance-simulator.ts \
    || echo "the acceptance simulator could not be erased after the previous release's iOS $label run" >&2
  return "$status"
}

# The tree whose acceptance specs drive the previous release's apps: that release's own, once it holds the
# rehearsal's case list. An older release has neither the list nor the keep-accounts mode, so the
# candidate's specs drive it, and a seed failure may then be a spec written for the candidate's screens.
rehearsal_specs_tree() {
  if previous_release_has_own_specs; then
    previous_release_tree
    return
  fi
  echo "upgrade rehearsal: the previous release has no $upgrade_cases_module, so the candidate's acceptance specs drive its apps; a failure in them may be a screen the candidate changed, not an upgrade defect" >&2
  echo "$repository_directory"
}

# One of the case lists in tests/acceptance/upgrade-cases.ts, as that tree defines it.
upgrade_cases() {
  local tree="$1" list="$2"
  (cd "$tree" && npx tsx -e "import('./$upgrade_cases_module').then(m => console.log(m.$list.join(' ')))")
}

# The previous release's Android debug app for the staging URL, built by that release's own build script,
# or by the steps that script runs for a release older than it.
build_previous_release_android() {
  run_within "$previous_release_build_timeout_seconds" "the previous release's Android build" \
    build_previous_release_android_in_tree
  echo "built the previous release's Android app for $(staging_origin)"
}

build_previous_release_android_in_tree() (
  JAVA_HOME="$(android_build_java_home)" \
    || fail "the previous release's Android build has no JDK Gradle accepts (see above); nothing was built"
  export JAVA_HOME
  cd "$(previous_release_tree)"
  if [ -f scripts/build/acceptance-android.ts ]; then
    SPEELY_ACCEPTANCE_BASE_URL="$(staging_origin)" npm run acceptance:android-build
  else
    SPEELY_NATIVE_PLATFORM=android SPEELY_API_ORIGIN="$(staging_origin)" npx tsx scripts/build/native-debug.ts
    android/gradlew -p android :app:assembleDebug
  fi
)

# Runs a command, and past the timeout stops it with everything it started and fails.
run_within() {
  local timeout_seconds="$1" description="$2" command_process deadline
  shift 2
  deadline=$((SECONDS + timeout_seconds))
  "$@" &
  command_process=$!
  while kill -0 "$command_process" 2>/dev/null; do
    if [ "$SECONDS" -ge "$deadline" ]; then
      stop_process_tree "$command_process"
      wait "$command_process" || true
      fail "timed out after ${timeout_seconds}s: $description"
    fi
    sleep 1
  done
  wait "$command_process"
}

stop_process_tree() {
  local child
  for child in $(pgrep -P "$1" || true); do stop_process_tree "$child"; done
  kill -TERM "$1" 2>/dev/null || true
}

# The adb the phone cases use (tests/acceptance/helpers/phone-settings.ts), on the phone the run names only.
phone_adb() {
  "${SPEELY_ADB:-adb}" -s "$SPEELY_PHYSICAL_SERIAL" "$@"
}

speely_android_package() {
  run_tsx -e "import('./scripts/device/android/physical-device.ts').then(m => console.log(m.speelyPackage))"
}

installed_app_sha256() {
  local package="$1"
  phone_adb shell "sha256sum \"\$(pm path $package | sed -n 's/^package://p' | head -n 1)\"" | cut -d' ' -f1
}

# A user of the previous release starts from that app's own data: the test phone's app and its data are
# replaced, and only an app built for staging is. The phone step later installs the candidate over it,
# keeping that data, as an app update does.
install_previous_release_android() {
  (
    cd "$repository_directory"
    SPEELY_ACCEPTANCE_BASE_URL="$(staging_origin)" npx tsx scripts/build/previous-release-android-install.ts \
      "$(previous_release_tree)/android/app/build/outputs/apk/debug/app-debug.apk"
  )
  installed_app_sha256 "$(speely_android_package)" >"$previous_app_sha256_file"
  [ -s "$previous_app_sha256_file" ] || fail "could not read back the app installed on $SPEELY_PHYSICAL_SERIAL"
  echo "installed the previous release's app on $SPEELY_PHYSICAL_SERIAL"
}

require_test_phone() {
  [ -n "${SPEELY_PHYSICAL_SERIAL:-}" ] \
    || fail "SPEELY_PHYSICAL_SERIAL names no test phone. $1"
}

expect_server_digest() {
  local description="$1" image="$2"
  expect_text "$description" "${image##*@}" "$(server_image_digests)"
}

# One case list against staging, run by the specs tree, its report under the label. kept_accounts names the
# file the cases keep their accounts in instead of deleting them, or is empty. The list comes from the specs tree,
# or from the tree named seventh.
run_acceptance_cases() {
  local tree="$1" list="$2" suite="$3" project="$4" label="$5" kept_accounts="$6" lists_tree="${7:-$1}"
  local resend_key listed
  local case_ids=()
  resend_key="$(acceptance_resend_key "The $label cases use staging's mail with it; none of them ran.")"
  listed="$(upgrade_cases "$lists_tree" "$list")"
  read -r -a case_ids <<<"$listed"
  [ "${#case_ids[@]}" -gt 0 ] || fail "$lists_tree/$upgrade_cases_module lists no $list"
  (
    cd "$tree"
    SPEELY_ACCEPTANCE_BASE_URL="$(staging_origin)" SPEELY_ACCEPTANCE_RESEND_API_KEY="$resend_key" \
      SPEELY_ACCEPTANCE_RUN_LABEL="$label" SPEELY_ACCEPTANCE_KEEP_ACCOUNTS="$kept_accounts" \
      npm run "$suite" -- --project="$project" --grep "$(case_pattern "${case_ids[@]}")"
  )
}

# One seed suite, its accounts kept. The previous release's own specs must pass. The candidate's specs, driving an
# older release, may fail on its screens: check-previous-seed.ts reports those and blocks on anything else.
run_seed_cases() {
  local tree="$1" list="$2" suite="$3" project="$4" label="$5" report="$6" since="$7" suite_status
  if previous_release_has_own_specs; then
    run_acceptance_cases "$tree" "$list" "$suite" "$project" "$label" "$upgrade_accounts_file"
    return
  fi
  set +e
  (
    set -e
    run_acceptance_cases "$tree" "$list" "$suite" "$project" "$label" "$upgrade_accounts_file"
  )
  suite_status=$?
  set -e
  run_tsx scripts/operations/staging/check-previous-seed.ts --suite "$report" --label "$label" \
    --cases "$(upgrade_cases "$tree" "$list")" --since "$since" --suite-status "$suite_status"
}

# A previous release older than the rehearsal is not built, installed or driven on the phone: each attempt met a
# new incompatibility in its old Android build. The next release carries the rehearsal, so this ends by itself.
# The record tells the steps after the switch, and the run's result, that the Android upgrade went unexercised.
skip_previous_release_android() {
  local commit
  commit="$(previous_release_commit)"
  # The phone step installs the candidate over the phone's app: refuse one built for another server now, as the
  # previous app's install would have.
  (
    cd "$repository_directory"
    SPEELY_ACCEPTANCE_BASE_URL="$(staging_origin)" npx tsx scripts/build/staging-test-phone-check.ts
  )
  echo "$commit" >"$previous_android_skipped_file"
  echo "previous: SKIPPED the previous release's Android app: $commit predates the upgrade rehearsal (no $upgrade_cases_module), so its app is not built, installed or seeded on the phone. Not exercised: on-device data the old Android app wrote (offline drafts, the capture queue, the device key) surviving the app update, and the old app against the candidate server. The server, web seed and every candidate step still run."
}

# A previous release older than the rehearsal has its iOS app neither built nor seeded on the simulator, by the
# rule that skips its Android app. The next release carries the case list, so this ends by itself.
skip_previous_release_ios() {
  local commit
  commit="$(previous_release_commit)"
  echo "$commit" >"$previous_ios_skipped_file"
  echo "previous: SKIPPED the previous release's iOS app: $commit predates the upgrade rehearsal (no $upgrade_cases_module), so its iOS app is not built or seeded on the simulator. Not exercised: the data the old iOS app seeds, and its requests (sign-up, saves, card text through Jev) against the candidate server. The candidate's iOS cases still run on the upgraded data."
}

# The commit the record in the file names, or nothing. A record left for another previous release (a run
# directory that outlived a production release) is ignored, so it cannot excuse a previous app's cases now.
previous_skipped_commit() {
  local skipped
  skipped="$(cat "$1" 2>/dev/null)" || return 0
  [ -s "$previous_release_commit_file" ] && [ "$skipped" = "$(cat "$previous_release_commit_file")" ] \
    || return 0
  echo "$skipped"
}

# The commit whose Android app the rehearsal skipped, or nothing when it ran.
previous_android_skipped_commit() {
  previous_skipped_commit "$previous_android_skipped_file"
}

# The commit whose iOS app the rehearsal skipped, or nothing when it ran.
previous_ios_skipped_commit() {
  previous_skipped_commit "$previous_ios_skipped_file"
}

# Which of the previous release's apps the rehearsal skipped, for a run's last line, or nothing when none was.
previous_apps_skipped_note() {
  local android ios apps
  android="$(previous_android_skipped_commit)"
  ios="$(previous_ios_skipped_commit)"
  if [ -n "$android" ] && [ -n "$ios" ]; then
    apps="Android and iOS apps were"
  elif [ -n "$android" ]; then
    apps="Android app was"
  elif [ -n "$ios" ]; then
    apps="iOS app was"
  else
    return 0
  fi
  echo "the previous release's $apps skipped (${android:-$ios} predates the rehearsal's case list)"
}

# A previous release older than the rehearsal is driven by the candidate's specs, which may stop on its screens
# before creating anything. One account seeded through the API, with what every release accepts, keeps the check
# after the switch meaningful whatever those cases manage. A refusal is no screen's doing, so it fails the step.
seed_previous_release_through_api() {
  run_tsx scripts/operations/staging/seed-previous-release.ts --accounts "$upgrade_accounts_file" \
    --email-file "$previous_api_seed_email_file" \
    || fail "previous: the previous release refused the screen-free API seed (sign-up and purchases), so the upgrade check would have no data it is sure of"
}

# The snapshot's rule for a kept account the deployment refuses: the previous release's own specs passed, so a
# refusal fails; the candidate's specs, driving an older release, may have failed before signing it up, but the
# account seeded through the API must be there.
snapshot_upgrade_seed() {
  local api_seed_email
  if previous_release_has_own_specs; then
    run_tsx scripts/operations/staging/snapshot-upgrade-seed.ts --accounts "$upgrade_accounts_file" \
      --refused-accounts fail
    return
  fi
  api_seed_email="$(cat "$previous_api_seed_email_file" 2>/dev/null)" && [ -n "$api_seed_email" ] \
    || fail "previous: no account seeded through the API is recorded in $previous_api_seed_email_file"
  run_tsx scripts/operations/staging/snapshot-upgrade-seed.ts --accounts "$upgrade_accounts_file" \
    --refused-accounts skip --required-email "$api_seed_email"
}

# Seeds staging through the previous release's apps while it still runs that release, then reads back what
# they stored, for the check after the switch.
step_previous() {
  expect_server_digest "the server still runs the previous release" "$(cat "$previous_release_image_file")"
  if [ "${phone_cases:-required}" != skipped ]; then
    require_test_phone "The previous release's app seeds staging from the test phone: attach it by USB and set it to its serial. Nothing was seeded."
  fi
  : >"$upgrade_accounts_file"
  rm -f "$previous_api_seed_email_file"
  rm -f "$previous_android_skipped_file" "$previous_ios_skipped_file"
  prepare_previous_release_tree
  local specs seed_started_at
  specs="$(rehearsal_specs_tree)"
  # The tree's own Playwright may want browsers this checkout's does not have.
  (cd "$specs" && npx playwright install chromium)
  seed_started_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  if ! previous_release_has_own_specs; then
    seed_previous_release_through_api
  fi
  run_seed_cases "$specs" webSeedCases test:acceptance desktop previous-release-seed \
    acceptance-results "$seed_started_at"

  if [ "${phone_cases:-required}" = skipped ]; then
    echo "previous: the phone seed skipped by --without-phone; this run is NOT an acceptance pass"
  elif ! previous_release_has_own_specs; then
    skip_previous_release_android
  else
    build_previous_release_android
    install_previous_release_android
    run_seed_cases "$specs" phoneSeedCases test:acceptance:phone phone \
      previous-release-phone-seed acceptance-phone-results "$seed_started_at"
  fi

  # The simulator needs no phone, so --without-phone does not skip it, as it does not skip the ios step.
  if previous_release_has_own_specs; then
    # The tree's own global setup builds its iOS app for staging, on the simulator its own specs name.
    run_previous_ios_cases iosSeedCases previous-release-ios-seed "$upgrade_accounts_file"
  else
    skip_previous_release_ios
  fi

  # Without a kept account the check after the switch would compare nothing and pass.
  [ -s "$upgrade_accounts_file" ] \
    || fail "previous: no seed case kept an account in $upgrade_accounts_file, so nothing would be checked after the switch"
  snapshot_upgrade_seed
  echo "previous: the previous release's apps seeded staging"
}

# The release tag's new image on the app VM, pulled before the restart, so the unit's own pull inside its start
# window only finds it there and the outage lasts the restart alone.
pull_release_on_server() {
  staging_ssh_script "$image_pull_timeout_seconds" <<'REMOTE'
set -euo pipefail
source /etc/speely/host.env
# The server unit's HOME, where its ExecStartPre keeps the registry credentials.
export HOME=/var/lib/speely
docker-credential-gcr configure-docker --registries="$REGISTRY_HOST" >/dev/null
timeout "$1" docker pull "$SERVER_IMAGE"
REMOTE
}

# As infra/scripts/deploy.sh updates production: the release tag moves to the candidate, then the server restarts.
step_switch() {
  local candidate
  candidate="$(cat "$release_candidate_file")"
  copy_server_image "$candidate"
  pull_release_on_server
  begin_planned_outage
  staging_ssh 'sudo systemctl restart speely-server.service'
  wait_until "$server_unit_timeout_seconds" "health after the switch to the candidate" staging_health_answers
  end_planned_outage
  expect_server_digest "the server runs the release candidate after the switch" "$candidate"
  echo "switch: staging runs the release candidate on the previous release's data"
}

# After the switch: the seeded data, read again through the candidate, and the previous release's apps against
# the candidate server, since users update the app later than the server. The candidate's own apps meet the same
# data in the later phone and ios steps.
step_upgraded() {
  run_tsx scripts/operations/staging/verify-upgrade-seed.ts
  run_previous_android_app_cases
  run_previous_ios_app_cases
}

run_previous_android_app_cases() {
  if [ "${phone_cases:-required}" = skipped ]; then
    echo "upgraded: the previous app's cases skipped by --without-phone; this run is NOT an acceptance pass"
    return 0
  fi
  local skipped_commit
  skipped_commit="$(previous_android_skipped_commit)"
  if [ -n "$skipped_commit" ]; then
    echo "upgraded: the seeded data is intact; the previous app's cases did NOT run: $skipped_commit's Android app was skipped by the previous step, so the old app against the candidate is untested"
    return 0
  fi
  require_test_phone "The previous release's app runs against the candidate on the test phone. No phone case ran."
  [ "$(installed_app_sha256 "$(speely_android_package)")" = "$(cat "$previous_app_sha256_file")" ] \
    || fail "the test phone no longer holds the previous release's app (the phone step replaces it): run the rehearsal again from up"
  require_previous_release_tree
  run_acceptance_cases "$(rehearsal_specs_tree)" previousAppCases test:acceptance:phone phone \
    previous-app ""
  echo "upgraded: the seeded data is intact, and the previous release's app works against the candidate"
}

# The previous release's iOS app, built again by its own specs for staging, against the candidate server.
run_previous_ios_app_cases() {
  local skipped_commit
  skipped_commit="$(previous_ios_skipped_commit)"
  if [ -n "$skipped_commit" ]; then
    echo "upgraded: the previous iOS app's cases did NOT run: $skipped_commit's iOS app was skipped by the previous step, so the old iOS app against the candidate is untested"
    return 0
  fi
  require_previous_release_tree
  run_previous_ios_cases iosPreviousAppCases previous-ios-app ""
  echo "upgraded: the previous release's iOS app works against the candidate"
}
