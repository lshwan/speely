---
title: "Staging case trace runs after the checks, pass or fail"
author: Shlee472
date: 2026-10-24
branch: lshwan/acceptance-trace-records
cost: { minutes: 14, tokens: 69949 }
touches:
  - infra/scripts/staging.sh
  - infra/scripts/staging/run.sh
  - infra/scripts/staging/steps.sh
  - scripts/operations/staging/acceptance-report.ts
  - scripts/operations/staging/acceptance-test-logs.ts
  - scripts/operations/staging/staging-run.ts
  - tests/acceptance/README.md
  - tests/tooling/acceptance-test-logs.test.ts
  - tests/tooling/staging-run-phases.test.ts
---

## Decided
- This supersedes the placement in "Staging acceptance case records: traces, ids, flow gaps": the case tracer (scripts/operations/staging/acceptance-test-logs.ts) no longer runs in step_logs. `check_and_trace` (infra/scripts/staging/run.sh), used by `staging.sh run` and `staging.sh check`, runs the check steps, then `trace_acceptance_cases` whatever failed, before down, so a failing case still gets its records. The first failure's status wins; a trace gap fails a run whose checks passed. `staging.sh logs` alone does not trace.
- `--results required` after passing checks: no case results since the run started is then a failure, not "nothing to trace".
## Watch out
- Run run_check_steps in a subshell under `set +e`: it switches -e back on and its nonzero return would end the caller; calling it under `||` or `if` would instead disable -e inside its step subshells.
- An unknown `--from` step must be refused before that subshell, or the trace still runs and waits out its ingestion margin.
