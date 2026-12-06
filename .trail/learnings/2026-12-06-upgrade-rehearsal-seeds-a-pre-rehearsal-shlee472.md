---
title: Upgrade rehearsal seeds a pre-rehearsal previous release through its API and snapshots only accounts that exist
author: Shlee472
date: 2026-12-06
branch: lshwan/staging-previous
cost: { minutes: 10, tokens: 174121 }
id: l-0c8aae8a
scope: repo
status: active
src: agent
touches:
  - scripts/operations/staging/upgrade-seed.ts
  - tests/tooling/staging-upgrade-seed.test.ts
  - docs/process/environments.md
  - infra/README.md
  - infra/scripts/staging/upgrade.sh
  - scripts/operations/staging/previous-release-api-seed.ts
  - scripts/operations/staging/seed-previous-release.ts
  - scripts/operations/staging/snapshot-upgrade-seed.ts
  - scripts/operations/staging/staging-api.ts
  - tests/tooling/staging-upgrade.test.ts
---

## Decided
- Refines "Upgrade rehearsal: a previous release older than the case list" (2026-10-27). When the previous release has no tests/acceptance/upgrade-cases.ts, step_previous first seeds one account through the API alone (seed-previous-release.ts → previous-release-api-seed.ts): sign-up without categoryConsent, three purchases in the personal ledger. A refusal fails the step. Why: the candidate's specs can die at the old sign-up screen (2026-12-06 run on ca67a02: 12 of 14 seed cases stopped on the removed categorization checkbox), and the upgrade check then had no data it was sure of.
- The snapshot takes --refused-accounts fail|skip. skip (pre-rehearsal only): a kept account whose every password gets 401 is logged NOT SNAPSHOTTED by name and left out; the registry keeps every account a case named, signed up or not. fail: the previous release's own specs passed, so a refusal is a defect. Any non-401 answer fails in both modes; an all-skipped snapshot still fails (schema min 1).
## Tried and ruled out
- Reusing staging-api signUp as it was: it always sends categoryConsent, and 05775ef's register schema is strict without it (400). Likewise personalGroupId parsed /api/me with the candidate's accountSummarySchema, which requires fields 05775ef lacks; it now parses loosely.
## Watch out
- The API seed must keep to what both releases accept; check with `git show <previous>:server/auth/routes.ts` and domain/contracts.ts when either contract changes.
In the code: infra/scripts/staging/upgrade.sh (seed_previous_release_through_api, refused_seed_accounts), scripts/operations/staging/upgrade-seed.ts (snapshotKeptAccounts), tests/tooling/staging-upgrade*.test.ts.
