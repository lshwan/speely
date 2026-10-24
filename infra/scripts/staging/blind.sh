#!/bin/bash
# Sourced by infra/scripts/staging.sh: the blind exploratory session that ends a run's checks
# (docs/process/environments.md, "A blind session ends the run"; docs/process/exploratory-sessions.md).

# The model the blind agent runs as; SPEELY_BLIND_MODEL overrides it. Budgets default in run-session.ts.
default_blind_model="claude-opus-5-5"

# run-session.ts names the session's report here (session-triage.ts), for check-triage.ts.
blind_session_pointer="$repository_directory/reports/staging-blind-session.json"

# Before a run creates anything billable: the agent's login, the claude CLI and ADB Keyboard on the test
# phone, all read without changing anything. A session from an earlier run is forgotten, so this run's
# summary never reports its findings.
prepare_blind_session() {
  rm -f "$blind_session_pointer"
  [ "${phone_cases:-required}" != skipped ] || return 0
  require_test_phone "The blind session that ends the run drives the test phone. Nothing was created."
  run_tsx scripts/device/exploratory/check-prerequisites.ts \
    || fail "the blind session that ends the run could not start (see above). Nothing was created."
}

acceptance_apk_path() {
  run_tsx -e "import('./scripts/build/acceptance-android-build.ts').then(m => console.log(m.acceptanceApkPath))"
}

# The blind session against staging, on the candidate's staging build the phone step installed. It
# registers its synthetic accounts through staging's mail, reading it back with the staging Resend key,
# which reaches only that process; the agent's environment is an allow-list that leaves it behind.
step_blind() {
  if [ "${phone_cases:-required}" = skipped ]; then
    echo "blind: skipped by --without-phone; this run is NOT an acceptance pass"
    return 0
  fi
  require_test_phone "The blind session drives the test phone. No session ran."
  # The harness and the APK it checks the phone against come from this checkout.
  require_recorded_candidate_checkout "No session ran."
  local built installed resend_key
  built="$(shasum -a 256 "$repository_directory/$(acceptance_apk_path)" | cut -d' ' -f1)"
  installed="$(installed_app_sha256 "$(speely_android_package)")"
  [ -n "$installed" ] && [ "$installed" = "$built" ] \
    || fail "blind: the test phone does not hold the candidate's staging build; run the phone step first (infra/scripts/staging.sh check --from phone). No session ran."
  resend_key="$(acceptance_resend_key "The blind session registers its accounts through staging's mail with it; no session ran.")"
  local budgets=()
  [ -z "${SPEELY_BLIND_BUDGET_MINUTES:-}" ] || budgets+=(--budget-minutes "$SPEELY_BLIND_BUDGET_MINUTES")
  [ -z "${SPEELY_BLIND_MAX_TURNS:-}" ] || budgets+=(--max-turns "$SPEELY_BLIND_MAX_TURNS")
  [ -z "${SPEELY_BLIND_MAX_BUDGET_USD:-}" ] || budgets+=(--max-budget-usd "$SPEELY_BLIND_MAX_BUDGET_USD")
  rm -f "$blind_session_pointer"
  (cd "$repository_directory" && SPEELY_ACCEPTANCE_RESEND_API_KEY="$resend_key" \
    npx tsx scripts/device/exploratory/run-session.ts --target staging \
    --model "${SPEELY_BLIND_MODEL:-$default_blind_model}" ${budgets[@]+"${budgets[@]}"})
}

# After the run: whether the blind session's findings still hold the release back.
report_blind_session_triage() {
  [ -f "$blind_session_pointer" ] || return 0
  run_tsx scripts/device/exploratory/check-triage.ts \
    || echo "staging: the release is NOT promotable until every blind-session finding is triaged (see above)"
}
