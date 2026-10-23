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

# Out of the environment before any child process starts, so none inherits a staging key.
staging_resend_key_from_environment="${SPEELY_STAGING_RESEND_API_KEY:-}"
staging_typesafe_key_from_environment="${SPEELY_STAGING_TYPESAFE_API_KEY:-}"
unset SPEELY_STAGING_RESEND_API_KEY SPEELY_STAGING_TYPESAFE_API_KEY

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

up_and_check() {
  step_up "$1"
  run_check_steps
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

# Down runs after any failure, interrupt or hangup, so a failed run never leaves billable resources.
run_acceptance() {
  local candidate="$1" run_status down_status log_follower
  check_up_inputs "$candidate"

  mkdir -p "$staging_directory"
  : >"$run_log"
  echo "the run logs to $run_log"
  set -m
  # Ignored before any child starts, so terraform and every step inherit it: a closed terminal stops nothing.
  trap '' HUP
  tail -n +1 -f "$run_log" &
  log_follower=$!
  exec >>"$run_log" 2>&1

  phase_interrupted=""
  phase_group=""
  trap interrupt_phase INT TERM
  run_phase up_and_check "$candidate"
  run_status=$phase_status

  # Nothing interrupts down halfway; to stop it, kill its process group by hand and run down again.
  trap '' INT TERM
  echo "tearing staging down"
  run_phase step_down
  down_status=$phase_status

  if [ "$down_status" -ne 0 ]; then
    echo "staging: teardown failed; billable resources may be left in $staging_project_id. Run: infra/scripts/staging.sh down"
  elif [ "$run_status" -ne 0 ]; then
    echo "staging: the acceptance run failed (see the step above); staging was torn down"
  else
    echo "the acceptance run passed, and staging was torn down"
  fi
  sleep 1
  kill "$log_follower" 2>/dev/null || true
  [ "$down_status" -eq 0 ] && [ "$run_status" -eq 0 ]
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
