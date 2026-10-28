#!/bin/bash
# The staging acceptance run on speely-staging (docs/process/environments.md, infra/README.md 스테이징).
# Usage:
#   infra/scripts/staging.sh run --image REGISTRY/PATH@sha256:DIGEST [--without-phone]
#       refuses to start, creating nothing, unless CI and both device suites passed on the candidate's commit;
#       then up on the image production runs now, the upgrade rehearsal's seed and switch to the candidate,
#       every check, the acceptance suite on the web, the phone and the iOS simulator, the cutover rehearsal,
#       a closing blind exploratory session on the phone, then down, whatever failed. The phone steps need
#       SPEELY_PHYSICAL_SERIAL, and the blind session CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY and ADB
#       Keyboard on the phone, all checked before anything is created; --without-phone skips them, and the
#       run then ends as NOT an acceptance pass.
#   infra/scripts/staging.sh up --image REGISTRY/PATH@sha256:DIGEST   up on production's image; the candidate waits for switch
#   infra/scripts/staging.sh check [--from STEP] [--without-phone]   the steps in order, without down
#   infra/scripts/staging.sh STEP                   one step
#   infra/scripts/staging.sh down [--all]
#       destroys everything billable and keeps the slow-to-create, near-free resources for the next
#       up; --all destroys those too and removes the delegation from the speely.app zone.
set -euo pipefail

# Out of the environment before any child process starts, so none inherits a staging key.
staging_resend_key_from_environment="${SPEELY_STAGING_RESEND_API_KEY:-}"
staging_typesafe_key_from_environment="${SPEELY_STAGING_TYPESAFE_API_KEY:-}"
unset SPEELY_STAGING_RESEND_API_KEY SPEELY_STAGING_TYPESAFE_API_KEY

# --without-phone, anywhere among the arguments, is the only way to skip the phone cases. Such a run
# is never an acceptance pass: run exits 1, and check exits with this status once every other step passed.
phone_cases=required
not_an_acceptance_pass_status=3
arguments=()
for argument in "$@"; do
  if [ "$argument" = --without-phone ]; then phone_cases=skipped; else arguments+=("$argument"); fi
done
set -- ${arguments[@]+"${arguments[@]}"}

staging_scripts="$(cd "$(dirname "$0")/staging" && pwd)"
for library in common up upgrade steps cutover down blind run; do
  # shellcheck source=/dev/null
  source "$staging_scripts/$library.sh"
done

# previous seeds the previous release staging comes up on, switch moves it to the candidate, and every later
# step runs on that data. logs comes after every scripted step, so its ERROR and log.rejected checks cover them;
# blind ends the checks, its own oracles watching staging's logs for its window. After the steps, passed or
# failed, check_and_trace (run.sh) traces every acceptance case.
check_steps=(previous switch upgraded provision edge seed acceptance phone ios operations reboot cutover logs blind)
usage="Usage: infra/scripts/staging.sh run --image IMAGE@sha256:DIGEST [--without-phone] | up --image IMAGE@sha256:DIGEST | check [--from STEP] [--without-phone] | STEP | down [--all] (STEP: ${check_steps[*]})"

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
  elif [ -n "$(previous_android_skipped_commit)" ]; then
    echo "every staging check passed, but the upgrade rehearsal skipped the previous release's Android app ($(previous_android_skipped_commit) predates the rehearsal): NOT a full upgrade rehearsal"
  else
    echo "every staging check passed"
  fi
}

is_check_step() {
  local step
  for step in "${check_steps[@]}"; do [ "$step" = "$1" ] && return 0; done
  return 1
}

candidate_argument() {
  [ "${1:-}" = --image ] && [ -n "${2:-}" ] || fail "$usage"
  echo "$2"
}

command="${1:-}"
case "$command" in
  run | up)
    candidate="$(candidate_argument "${2:-}" "${3:-}")"
    if [ "$command" = run ]; then run_acceptance "$candidate"; else step_up "$candidate"; fi
    ;;
  down) step_down "${2:-}" ;;
  check)
    prepare_staging_run
    case "${2:-}" in
      '') check_and_trace ;;
      --from) check_and_trace "${3:?$usage}" ;;
      *) fail "$usage" ;;
    esac
    [ "$phone_cases" != skipped ] || exit "$not_an_acceptance_pass_status"
    ;;
  *)
    is_check_step "$command" || fail "$usage"
    prepare_staging_run
    "step_$command"
    ;;
esac
