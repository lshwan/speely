---
title: Previous-release trace exemption is decided by commit
author: Shlee472
date: 2026-10-27
branch: lshwan/staging-previous-step
cost: { minutes: 4, tokens: 30707 }
touches:
  - infra/README.md
  - infra/scripts/staging/steps.sh
  - scripts/operations/staging/acceptance-test-logs.ts
  - tests/tooling/acceptance-test-logs.test.ts
  - tests/tooling/staging-upgrade.test.ts
  - docs/process/environments.md
  - infra/scripts/staging/upgrade.sh
  - scripts/operations/staging/acceptance-flows.ts
  - scripts/operations/staging/acceptance-report.ts
  - scripts/operations/staging/check-previous-seed.ts
---

## Decided
- Supersedes the "omitted when the previous and candidate digests match" bullet in "Upgrade rehearsal: a previous release older than the case list". trace_acceptance_cases (infra/scripts/staging/steps.sh) resolves the candidate's commit with release_commit_of. It passes --previous-release P --candidate-release C only when the commits differ. acceptance-test-logs.ts refuses --previous-release without a different --candidate-release.
- If the candidate's commit can't be resolved, the trace fails loudly rather than tracing without the exemption.
## Tried and ruled out
- Comparing image digests: a candidate rebuilt from production's commit (new base image, same SPEELY_RELEASE) logs the same runtime.release, so its own missing checkpoints would be exempted.
## Watch out
- Declare `local` on its own line before `candidate_release="$(release_commit_of …)"`, so a failed substitution trips set -e.
