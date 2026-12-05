#!/bin/bash
# Sourced by infra/scripts/staging.sh: `staging.sh run` brings staging up, runs every check and
# always tears it down, whatever failed or interrupted it.

up_and_check() {
  step_up "$1"
  check_and_trace
}

# The checks, then every acceptance case traced whatever failed, so a failing case still gets its records.
# The first failure's status wins; a trace that finds a gap fails a run whose checks passed.
check_and_trace() {
  local check_status trace_status results
  # Inside the subshell below, an unknown step would end only the checks, and the trace would still wait on Cloud Logging.
  if [ -n "${1:-}" ] && ! is_check_step "$1"; then fail "unknown step $1. $usage"; fi
  set +e
  # A subshell: run_check_steps switches -e back on, and its nonzero return would end this shell here.
  (run_check_steps "$@")
  check_status=$?
  # Checks that passed ran every case, so they must have left results; failed ones may have stopped before any.
  results=optional
  [ "$check_status" -ne 0 ] || results=required
  echo "== staging: tracing the acceptance cases"
  (
    set -e
    trace_acceptance_cases "$results"
  )
  trace_status=$?
  set -e
  [ "$check_status" -eq 0 ] || return "$check_status"
  return "$trace_status"
}

# Every check step from the named one (the first by default) in order, stopping at the first failure.
run_check_steps() {
  local from="${1:-${check_steps[0]}}" started=0 step status
  for step in "${check_steps[@]}"; do
    [ "$step" = "$from" ] && started=1
    [ "$started" -eq 1 ] || continue
    echo "== staging step: $step"
    # set -e inside the subshell: it inherits the +e around it, and an if or || would switch it off.
    set +e
    (
      set -e
      "step_$step"
    )
    status=$?
    set -e
    if [ "$status" -ne 0 ]; then
      echo "staging step $step failed; after a fix, resume with: infra/scripts/staging.sh check --from $step" >&2
      return "$status"
    fi
  done
  [ "$started" -eq 1 ] || fail "unknown step $from. $usage"
  if [ "$phone_cases" = skipped ]; then
    echo "every other staging check passed, but --without-phone skipped the phone cases: NOT an acceptance pass" >&2
  elif [ -n "$(previous_apps_skipped_note)" ]; then
    echo "every staging check passed, but $(previous_apps_skipped_note): NOT a full upgrade rehearsal"
  else
    echo "every staging check passed"
  fi
  phone_one_shape_note
}

# Runs a phase as its own process group (job control is on in run), so a terminal's Ctrl-C reaches
# only this shell, which forwards one TERM: terraform stops cleanly on a single signal, not two.
run_phase() {
  set +e
  (
    trap 'exit 143' TERM
    set -e
    "$@"
  ) </dev/null &
  phase_group=$!
  [ -z "$phase_interrupted" ] || stop_phase_group
  # Polled rather than waited on: wait never returns for a group stopped by a read from the terminal.
  while kill -0 "$phase_group" 2>/dev/null; do
    if phase_stopped_on_terminal; then
      echo "a step stopped waiting for terminal input; stopping the step"
      phase_interrupted=1
      stop_phase_group
    fi
    sleep 1
  done
  while :; do
    wait "$phase_group"
    phase_status=$?
    kill -0 "$phase_group" 2>/dev/null || break
  done
  # A step's children may still be stopping after the step's own shell exits; down needs the state lock.
  while pgrep -g "$phase_group" >/dev/null; do sleep 1; done
  phase_group=""
  set -e
}

phase_stopped_on_terminal() {
  ps -A -o pgid=,stat= | awk -v group="$phase_group" '$1 == group && $2 ~ /T/ { found = 1 } END { exit !found }'
}

# CONT as well, so a stopped process receives the TERM.
stop_phase_group() {
  [ -n "${phase_group:-}" ] || return 0
  kill -TERM -- "-$phase_group" 2>/dev/null || true
  kill -CONT -- "-$phase_group" 2>/dev/null || true
}

# Only the first interrupt is forwarded: a second signal makes terraform abandon its state mid-apply.
interrupt_phase() {
  if [ -n "$phase_interrupted" ]; then
    echo "already stopping the running step; to force it, kill its process group by hand, then run down"
    return
  fi
  phase_interrupted=1
  echo "interrupted; stopping the running step, then tearing staging down"
  stop_phase_group
}

# Fault injection is covered by the local suites only, so a run starts only on a commit where CI and both device
# suites passed (docs/process/environments.md, "Fault injection stays local, on the same commit"). No override.
check_same_commit_gate() {
  local commit
  commit="$(release_commit_of "$1" "the release candidate" "Nothing was created.")"
  run_tsx scripts/operations/staging/check-same-commit-gate.ts "$commit" \
    || fail "the same-commit gate did not pass on $commit, the commit the release candidate $1 was built from. Nothing was created."
}

# Whether the steps from the named one on hold one that builds the Android app and installs it on the test phone.
range_builds_phone_app() {
  local from="$1" started=0 step build_step
  for step in "${check_steps[@]}"; do
    [ "$step" = "$from" ] && started=1
    [ "$started" -eq 1 ] || continue
    for build_step in "${phone_build_steps[@]}"; do
      [ "$step" = "$build_step" ] && return 0
    done
  done
  return 1
}

# What the phone steps need from this Mac, checked before anything is created or billed when the steps from the
# named one (the first by default) on build the Android app: a test phone holding no Speely app built for another
# server, and a JDK Gradle accepts. It never installs over or uninstalls an app. Each tool's refusal says what to do.
check_phone_build_inputs() {
  local consequence="$1" from="${2:-${check_steps[0]}}" java_home domain
  if [ "${phone_cases:-required}" = skipped ]; then
    echo "pre-create: the test phone and Android build checks skipped by --without-phone"
    return 0
  fi
  if ! range_builds_phone_app "$from"; then
    echo "pre-create: the test phone and Android build checks skipped: no step from $from on builds the Android app (${phone_build_steps[*]})"
    return 0
  fi
  require_test_phone "The phone steps install the candidate on it. $consequence"
  domain="$(staging_domain_from_tfvars)" && [ -n "$domain" ] \
    || fail "pre-create: $staging_tfvars names no domain. $consequence"
  java_home="$(android_build_java_home)" \
    || fail "pre-create: the Android build JDK check refused (see above). $consequence"
  echo "pre-create: the Android build JDK passed ($java_home)"
  (
    cd "$repository_directory"
    SPEELY_ACCEPTANCE_BASE_URL="https://$domain" npx tsx scripts/build/staging-test-phone-check.ts
  ) || fail "pre-create: the test phone check refused $SPEELY_PHYSICAL_SERIAL (see above). $consequence"
  echo "pre-create: the test phone $SPEELY_PHYSICAL_SERIAL passed (no Speely app built for another server)"
}

# Every check run_acceptance passed before creating anything, for the run log, which starts after them.
pre_create_checks_passed() {
  local checks="the candidate inputs, the same-commit gate, the candidate checkout"
  if [ "${phone_cases:-required}" = skipped ]; then
    echo "$checks (the phone checks skipped by --without-phone)"
  else
    echo "$checks, the blind session's prerequisites, the Android build JDK, the test phone's app"
  fi
}

# Down runs after any failure, interrupt or hangup, so a failed run never leaves billable resources.
run_acceptance() {
  local candidate="$1" run_status down_status log_follower ios_stall_count skipped_apps_note one_shape_note
  check_up_inputs "$candidate"
  check_same_commit_gate "$candidate"
  require_candidate_checkout "$candidate" "Nothing was created."
  prepare_blind_session
  check_phone_build_inputs "Nothing was created."

  mkdir -p "$staging_directory"
  : >"$run_log"
  echo "the run logs to $run_log"
  set -m
  # Ignored before any child starts, so terraform and every step inherit it: a closed terminal stops nothing.
  trap '' HUP
  tail -n +1 -f "$run_log" &
  log_follower=$!
  exec >>"$run_log" 2>&1
  echo "pre-create checks passed: $(pre_create_checks_passed)"

  phase_interrupted=""
  phase_group=""
  trap interrupt_phase INT TERM
  run_phase up_and_check "$candidate"
  run_status=$phase_status
  # Read before down, which removes the run directory it lives in.
  ios_stall_count="$(cat "$ios_stall_retries_file" 2>/dev/null || echo "no iOS stall count recorded")"
  skipped_apps_note="$(previous_apps_skipped_note)"
  one_shape_note="$(phone_one_shape_note)"

  # Nothing interrupts down halfway; to stop it, kill its process group by hand and run down again.
  trap '' INT TERM
  # Cleared after the trap, so an interrupt of up cannot reach the down phase through run_phase.
  phase_interrupted=""
  echo "tearing staging down"
  run_phase step_down
  down_status=$phase_status

  if [ "$down_status" -ne 0 ]; then
    echo "staging: teardown failed; billable resources may be left in $staging_project_id. Run: infra/scripts/staging.sh down"
  elif [ "$run_status" -ne 0 ]; then
    echo "staging: the acceptance run failed (see the step above); staging was torn down"
  elif [ "${phone_cases:-required}" = skipped ]; then
    echo "staging: every check that ran passed, but the phone cases were skipped (--without-phone): this run is NOT an acceptance pass; staging was torn down"
  elif [ -n "$skipped_apps_note" ]; then
    echo "the acceptance run passed ($ios_stall_count), but NOT as a full upgrade rehearsal: $skipped_apps_note, so the old app meeting the candidate went untested; staging was torn down"
  else
    echo "the acceptance run passed ($ios_stall_count), and staging was torn down"
  fi
  [ -z "$one_shape_note" ] || echo "staging: $one_shape_note"
  report_blind_session_triage
  sleep 1
  kill "$log_follower" 2>/dev/null || true
  [ "$down_status" -eq 0 ] && [ "$run_status" -eq 0 ] && [ "${phone_cases:-required}" != skipped ]
}
