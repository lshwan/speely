#!/bin/bash
# Sourced by infra/scripts/staging.sh: the upgrade rehearsal (docs/process/environments.md, "The upgrade is
# rehearsed"). Up stands staging up on the image production runs now; the previous release's web app and its
# installed Android app seed it; the switch then moves staging to the candidate as a deploy moves production.

# The acceptance cases that seed through the previous release's apps, between them every feature that stores
# something: accounts, verified emails and recovered passwords, purchases and refunds, people, imports read by
# Jev, table categories, a shared ledger with its members, invites and categories, rules, the pattern consent,
# a saved diary, and a deleted partner's handed-over ledger. The phone adds its own sign-up, saves and a joined
# shared ledger.
upgrade_web_seed_cases=(W04 W05 W08 W09 W10 W12 W15 W16 W18 W22)
upgrade_phone_seed_cases=(P01 P03)
# A user who has not updated the app yet, against the candidate server: sign-up, a save and a read, then a
# password change and sign-in.
previous_app_cases=(P01 P11)

# A Playwright --grep matching the cases by their ids, e.g. \[(W04|W05)\].
case_pattern() {
  local IFS='|'
  echo "\\[($*)\\]"
}

# The SPEELY_RELEASE build argument infra/scripts/deploy.sh stamps into the image, from its config.
# An image with attestations is an index: its linux/amd64 image is the server.
release_from_image_config='(if has("config") then . else (.["linux/amd64"] // {}) end)
  | (.config.Env // [])[] | select(startswith("SPEELY_RELEASE=")) | ltrimstr("SPEELY_RELEASE=")'

# Read only: production's registry is never written to.
production_release_image() {
  local digest
  digest="$(gcloud artifacts docker images describe "$production_server_image:$production_release_tag" \
    --project "$production_project_id" --format='value(image_summary.digest)')"
  [[ "$digest" =~ ^sha256:[a-f0-9]{64}$ ]] \
    || fail "could not read the digest production runs ($production_server_image:$production_release_tag), got: ${digest:-nothing}. Nothing was created."
  echo "$production_server_image@$digest"
}

# The previous release is the commit production's image was built from; its app builds derive from it.
release_commit_of() {
  local image="$1" release commit
  gcloud auth configure-docker "${image%%/*}" --quiet >&2
  release="$(docker buildx imagetools inspect "$image" --format '{{json .Image}}' \
    | jq -r "$release_from_image_config")"
  [[ "$release" =~ ^[0-9a-f]{7,40}$ ]] \
    || fail "$image records no git revision in SPEELY_RELEASE (got: ${release:-nothing}), so the previous release's app builds cannot be derived. Nothing was created."
  commit="$(git -C "$repository_directory" rev-parse --verify --quiet "$release^{commit}")" \
    || fail "the previous release $release is not in this checkout: git fetch origin, then run again. Nothing was created."
  git -C "$repository_directory" merge-base --is-ancestor "$commit" HEAD \
    || fail "the previous release $commit is not an ancestor of this checkout: run staging.sh from the candidate's commit. Nothing was created."
  echo "$commit"
}

# Before anything is created: the previous release, recorded for every later step.
resolve_previous_release() {
  local image commit
  image="$(production_release_image)"
  commit="$(release_commit_of "$image")"
  mkdir -p "$run_directory"
  echo "$image" >"$previous_release_image_file"
  echo "$commit" >"$previous_release_commit_file"
  echo "the previous release is $commit, running in production as $image"
}

previous_release_commit() {
  [ -s "$previous_release_commit_file" ] || fail "no previous release recorded: run infra/scripts/staging.sh up first"
  cat "$previous_release_commit_file"
}

previous_release_apk() {
  echo "$previous_release_build_directory/$(previous_release_commit)/android/app/build/outputs/apk/debug/app-debug.apk"
}

# The previous release's Android debug app for the staging URL, built from that commit's own sources and
# scripts. The patched native libraries are slow to build; that commit's preparation reuses this
# checkout's only if they verify against its inputs.
build_previous_release_android() {
  local commit source cache
  commit="$(previous_release_commit)"
  source="$previous_release_build_directory/$commit"
  rm -rf "$previous_release_build_directory"
  mkdir -p "$source/.cache"
  git -C "$repository_directory" archive --format=tar "$commit" | tar -x -C "$source"
  for cache in native-android-ready private-native-android; do
    if [ -d "$repository_directory/.cache/$cache" ]; then
      cp -R "$repository_directory/.cache/$cache" "$source/.cache/"
    fi
  done
  if [ -f "$repository_directory/android/local.properties" ]; then
    cp "$repository_directory/android/local.properties" "$source/android/"
  fi
  (
    cd "$source"
    npm ci
    SPEELY_NATIVE_PLATFORM=android SPEELY_API_ORIGIN="$(staging_origin)" npx tsx scripts/build/native-debug.ts
    android/gradlew -p android :app:assembleDebug
  )
  echo "built the previous release's Android app ($commit) for $(staging_origin)"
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
# replaced. The phone step later installs the candidate over it, keeping that data, as an app update does.
install_previous_release_android() {
  local package apk
  package="$(speely_android_package)"
  apk="$(previous_release_apk)"
  # Fails when the app is not installed, which is the state the install wants.
  phone_adb uninstall "$package" || true
  phone_adb install "$apk"
  installed_app_sha256 "$package" >"$previous_app_sha256_file"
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

# The acceptance cases named, against staging, their report under the label. kept_accounts names the file
# the cases keep their accounts in instead of deleting them, or is empty.
run_acceptance_cases() {
  local suite="$1" project="$2" label="$3" kept_accounts="$4" resend_key
  shift 4
  resend_key="$(acceptance_resend_key "The $label cases use staging's mail with it; none of them ran.")"
  (
    cd "$repository_directory"
    SPEELY_ACCEPTANCE_BASE_URL="$(staging_origin)" SPEELY_ACCEPTANCE_RESEND_API_KEY="$resend_key" \
      SPEELY_ACCEPTANCE_RUN_LABEL="$label" SPEELY_ACCEPTANCE_KEEP_ACCOUNTS="$kept_accounts" \
      npm run "$suite" -- --project="$project" --grep "$(case_pattern "$@")"
  )
}

# Seeds staging through the previous release's apps while it still runs that release, then reads back what
# they stored, for the check after the switch.
step_previous() {
  expect_server_digest "the server still runs the previous release" "$(cat "$previous_release_image_file")"
  : >"$upgrade_accounts_file"
  run_acceptance_cases test:acceptance desktop previous-release-seed "$upgrade_accounts_file" \
    "${upgrade_web_seed_cases[@]}"

  if [ "${phone_cases:-required}" = skipped ]; then
    echo "previous: the phone seed skipped by --without-phone; this run is NOT an acceptance pass"
  else
    require_test_phone "The previous release's app seeds staging from the test phone: attach it by USB and set it to its serial. Nothing was seeded from the phone."
    build_previous_release_android
    install_previous_release_android
    run_acceptance_cases test:acceptance:phone phone previous-release-phone-seed \
      "$upgrade_accounts_file" "${upgrade_phone_seed_cases[@]}"
  fi

  run_tsx scripts/operations/staging/snapshot-upgrade-seed.ts
  echo "previous: the previous release's apps seeded staging"
}

# As infra/scripts/deploy.sh updates production: the release tag moves to the candidate, then the server restarts.
step_switch() {
  local candidate
  candidate="$(cat "$release_candidate_file")"
  copy_server_image "$candidate"
  begin_planned_outage
  staging_ssh 'sudo systemctl restart speely-server.service'
  wait_until "$server_unit_timeout_seconds" "health after the switch to the candidate" staging_health_answers
  end_planned_outage
  expect_server_digest "the server runs the release candidate after the switch" "$candidate"
  echo "switch: staging runs the release candidate on the previous release's data"
}

# After the switch: the seeded data, read again through the candidate, and the previous release's installed
# app against the candidate server, since users update the app later than the server.
step_upgraded() {
  run_tsx scripts/operations/staging/verify-upgrade-seed.ts
  if [ "${phone_cases:-required}" = skipped ]; then
    echo "upgraded: the previous app's cases skipped by --without-phone; this run is NOT an acceptance pass"
    return 0
  fi
  require_test_phone "The previous release's app runs against the candidate on the test phone. No phone case ran."
  [ "$(installed_app_sha256 "$(speely_android_package)")" = "$(cat "$previous_app_sha256_file")" ] \
    || fail "the test phone no longer holds the previous release's app (the phone step replaces it): run the rehearsal again from up"
  run_acceptance_cases test:acceptance:phone phone previous-app "" "${previous_app_cases[@]}"
  echo "upgraded: the seeded data is intact, and the previous release's app works against the candidate"
}
