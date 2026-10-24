---
title: "Staging same-commit gate: where device-suite passes live"
author: Shlee472
date: 2026-10-24
branch: lshwan/same-commit-gate
cost: { minutes: 13, tokens: 201835 }
touches:
  - docs/process/environments.md
  - infra/README.md
  - infra/scripts/staging.sh
  - infra/scripts/staging/run.sh
  - infra/scripts/staging/upgrade.sh
  - playwright.device.config.ts
  - scripts/device/ios/ios-suite.ts
  - scripts/device/suite-runs.ts
  - scripts/operations/staging/check-same-commit-gate.ts
  - scripts/operations/staging/same-commit-gate.ts
---

## Decided
- `staging.sh run` checks the gate before creating anything (`check_same_commit_gate` in infra/scripts/staging/run.sh). It reads the candidate's commit from its image's SPEELY_RELEASE through `release_commit_of`, which now takes a role argument. Only `run` is gated, not `up` or `check`.
- Device-suite records live in the clone's git common directory (`speely-suite-runs/<commit>/<suite>.json`), so every Orca worktree shares them. A record holds commit, suite, outcome and time only. The latest full run on a commit replaces earlier ones. Writers are scripts/device/suite-runs.ts, the device config's reporter (tests/device/helpers/suite-run-reporter.ts) and the end of ios-suite.ts.
- CI counts only the latest *push* run of check.yml for the sha: a PR run tests a merge commit, not the sha. Every job must be success.
- No override: environments.md allows none.

## Tried and ruled out
- GitHub commit statuses as the record: they add a third-party write to device runs and need network and gh auth at the end of every run. A local record is enough, since staging runs on the same Mac.
- A per-worktree `.cache/` record: the suite and staging often run in different worktrees.

## Watch out
- The trail installer leaves .claude/settings.json dirty in worktrees, so the clean-tree check ignores `.claude/` and `.trail/`. Without that exception no run would ever record.
- A narrowed Playwright run is detected from process.argv in the runner (anything beyond -c/--config). `forbidOnly: true` covers a committed `.only`.
- trail check flags many lexical false positives on this change's files.
