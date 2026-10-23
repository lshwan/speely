#!/bin/bash
# The staging acceptance run on speely-staging (docs/process/environments.md, infra/README.md 스테이징).
# Usage:
#   infra/scripts/staging.sh run --image REGISTRY/PATH@sha256:DIGEST
#       up, every check, the acceptance suite, the cutover rehearsal, then down, whatever failed.
#   infra/scripts/staging.sh up --image REGISTRY/PATH@sha256:DIGEST
#   infra/scripts/staging.sh check [--from STEP]   the steps in order, without down
#   infra/scripts/staging.sh STEP                   one step
#   infra/scripts/staging.sh down
set -euo pipefail

staging_scripts="$(cd "$(dirname "$0")/staging" && pwd)"
for library in common up steps cutover down; do
  # shellcheck source=/dev/null
  source "$staging_scripts/$library.sh"
done

# logs runs last, so its ERROR and log.rejected checks cover every step before it.
check_steps=(provision edge seed acceptance operations reboot cutover logs)
usage="Usage: infra/scripts/staging.sh run --image IMAGE@sha256:DIGEST | up --image IMAGE@sha256:DIGEST | check [--from STEP] | STEP | down (STEP: ${check_steps[*]})"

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
  echo "every staging check passed"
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

# Down runs after any failure or interruption, so a failed run never leaves billable resources.
run_acceptance() {
  local candidate="$1" run_status down_status
  check_up_inputs "$candidate"
  trap 'echo "interrupted; tearing staging down" >&2' INT TERM
  # After a hangup the parent writes to the log, so a dead terminal or pipe reader cannot kill it before down.
  trap 'mkdir -p "$staging_directory" && exec >>"$teardown_log" 2>&1 && echo "hangup; tearing staging down"' HUP
  set +e
  (
    set -e
    step_up "$candidate"
    run_check_steps
  )
  run_status=$?

  # Down ignores hangups and writes only to its log, so a closed terminal cannot stop it halfway.
  trap '' HUP
  mkdir -p "$staging_directory"
  echo "tearing staging down; follow it with: tail -f $teardown_log"
  (
    set -e
    step_down
  ) >>"$teardown_log" 2>&1
  down_status=$?
  tail -n 15 "$teardown_log"
  set -e
  trap - INT TERM HUP

  [ "$down_status" -eq 0 ] || fail "teardown failed; billable resources may be left in $staging_project_id"
  [ "$run_status" -eq 0 ] || fail "the acceptance run failed (see the step above); staging was torn down"
  echo "the acceptance run passed, and staging was torn down"
}

command="${1:-}"
case "$command" in
  run | up)
    candidate="$(candidate_argument "${2:-}" "${3:-}")"
    if [ "$command" = run ]; then run_acceptance "$candidate"; else step_up "$candidate"; fi
    ;;
  down) step_down ;;
  check)
    prepare_staging_run
    case "${2:-}" in
      '') run_check_steps ;;
      --from) run_check_steps "${3:?$usage}" ;;
      *) fail "$usage" ;;
    esac
    ;;
  *)
    is_check_step "$command" || fail "$usage"
    prepare_staging_run
    "step_$command"
    ;;
esac
