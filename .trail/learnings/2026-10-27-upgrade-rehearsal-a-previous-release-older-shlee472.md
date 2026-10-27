---
title: "Upgrade rehearsal: a previous release older than the case list"
author: Shlee472
date: 2026-10-27
branch: lshwan/staging-previous-step
cost: { minutes: 15, tokens: 290423 }
touches:
  - docs/process/environments.md
  - infra/README.md
  - infra/scripts/staging/steps.sh
  - infra/scripts/staging/upgrade.sh
  - scripts/operations/staging/acceptance-flows.ts
  - scripts/operations/staging/acceptance-report.ts
  - scripts/operations/staging/acceptance-test-logs.ts
  - tests/acceptance/README.md
  - tests/acceptance/helpers/acceptance-test.ts
  - tests/acceptance/helpers/browser-guards.ts
---

## Decided
- Supersedes "the run log says a seed failure may then be a changed screen" in the upgrade-rehearsal learning. When the previous tree lacks tests/acceptance/upgrade-cases.ts, each seed suite runs under set +e and scripts/operations/staging/check-previous-seed.ts (pure logic in previous-seed.ts) judges its Playwright report: failed/timedOut cases are logged NOT BLOCKING with their first error line; it blocks on a listed case with no result or unfinished, a failure naming a 5xx answer or a request to production (strings from tests/acceptance/helpers/browser-guards.ts), or a nonzero suite exit with every case passed. 5xx/ERROR/log.rejected records are left to the logs step, which reads all staging logging since the run started. The previous release's own specs still block on any failure.
- step_previous fails before the snapshot when no account was kept: an empty snapshot would make verify-upgrade-seed pass trivially.
- The tracer takes --previous-release <commit> (omitted when the previous and candidate digests match). A missing-checkpoint gap on a request whose server record's runtime.release (12-char commit prefix) names that commit is listed apart and fails nothing; every other gap type stays a defect.
- [P18] in `upgraded` (old app vs candidate server) stays blocking: it is where an old client meets the new server.
- The acceptance fixture also waits for /api/account/deletion-result's own 20/min per-address budget (waitForDeletionResultBudget with an origin). All acceptance browsers share one address, and every signed-in web app calls the route on mount, every 30 s and on visibility changes.
- Synthetic card messages carry 일시불. Without it, Jev rightly answers that installments are unknown and the row is refused at registration (zod), in both old and new releases.
## Tried and ruled out
- Blaming W09 on the candidate's spec meeting the old client: ImportDialog differs only by aria-pressed, contracts are unchanged, and delimitedSectionCells returns undefined for plain card text, so extraction is identical.
- Relabelling server-only gaps as previous-release gaps: they are about the load balancer, not about what the old server could log.
## Watch out
- Staging Jev latency (~200 ms) looks synthetic but is the real jev-1.14.0.
- A failure screenshot in test-results/ shows which field the refused row lacked. Records never carry row data.
