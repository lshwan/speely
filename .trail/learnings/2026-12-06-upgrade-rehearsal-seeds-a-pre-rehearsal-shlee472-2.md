---
title: "Upgrade rehearsal seeds a pre-rehearsal previous release through its API, and the snapshot must hold that account"
author: Shlee472
date: 2026-12-06
branch: lshwan/staging-previous
cost: { minutes: 3, tokens: 19512 }
id: l-32e40e1b
scope: repo
status: active
replaces: l-0c8aae8a
src: agent
touches:
  - docs/process/environments.md
  - infra/README.md
  - infra/scripts/staging/common.sh
  - infra/scripts/staging/upgrade.sh
  - scripts/operations/staging/seed-previous-release.ts
  - scripts/operations/staging/snapshot-upgrade-seed.ts
  - scripts/operations/staging/upgrade-seed.ts
  - tests/tooling/staging-upgrade-seed.test.ts
  - tests/tooling/staging-upgrade.test.ts
  - tests/acceptance/upgrade-cases.ts
---

## Decided
- Refines "Upgrade rehearsal: a previous release older than the case list" (2026-10-27). When the previous release has no tests/acceptance/upgrade-cases.ts, step_previous first seeds one account through the API alone: sign-up without categoryConsent, three purchases in the personal ledger. A refusal fails the step. Why: the candidate's specs can die at the old sign-up screen (2026-12-06 run on ca67a02: 12 of 14 seed cases stopped on the removed categorization checkbox), and the upgrade check then had no data it was sure of.
- The snapshot takes --refused-accounts fail|skip and --required-email. skip (pre-rehearsal only): a kept account the deployment refuses every password of is logged NOT SNAPSHOTTED by name and left out, since the registry keeps every account a case named, signed up or not. The API-seeded account is required: refused or missing fails (orchestrator review: it is the one account the change guarantees). fail: the previous release's own specs passed, so any refusal fails. A non-401 answer fails in both modes.
## Tried and ruled out
- Reusing staging-api signUp as it was: it always sends categoryConsent, and 05775ef's strict register schema refuses it (400). personalGroupId parsed /api/me with the candidate's accountSummarySchema, which needs fields 05775ef lacks; it now parses loosely.
- Claiming a cause in the skip reason ("the case failed before sign-up"): the registry carries no case id, so the reason states only what was observed.
## Watch out
- bash 3.2 ignores a failing $(cat) inside an argument; the email file is read in an assignment with || fail.
- The API seed must keep to what both releases accept; recheck with `git show <previous>:server/auth/routes.ts` when either contract changes.
In the code: infra/scripts/staging/upgrade.sh (seed_previous_release_through_api, snapshot_upgrade_seed), common.sh (previous_api_seed_email_file), scripts/operations/staging/upgrade-seed.ts (snapshotKeptAccounts), seed-previous-release.ts, tests/tooling/staging-upgrade*.test.ts.
