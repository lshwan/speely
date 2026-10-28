---
title: Upgrade rehearsal skips the old Android app of a release older than the rehearsal
author: Shlee472
date: 2026-10-28
branch: lshwan/staging-skip-old-android
cost: { minutes: 7, tokens: 113026 }
touches:
  - docs/process/environments.md
  - infra/README.md
  - infra/scripts/staging.sh
  - infra/scripts/staging/common.sh
  - infra/scripts/staging/run.sh
  - infra/scripts/staging/upgrade.sh
  - tests/tooling/staging-run-phases.test.ts
  - tests/tooling/staging-upgrade.test.ts
  - tests/acceptance/upgrade-cases.ts
---

## Decided
- Supersedes "[P18] in `upgraded` ... stays blocking" in "Upgrade rehearsal: a previous release older than the case list" (2026-10-27) for a previous release without upgrade-cases.ts: there [P18] does not run, and the run says so. With the case list it still blocks.
- User decision ("skip the old android app once"): when the previous release has no tests/acceptance/upgrade-cases.ts (previous_release_has_own_specs false), step_previous (infra/scripts/staging/upgrade.sh) does not build, install or phone-seed the old Android app. Server, web seed, switch, survival check and every candidate step still run.
- skip_previous_release_android writes the commit to $previous_android_skipped_file (run directory, common.sh) and logs SKIPPED with the commit and the lost coverage (on-device data surviving the app update, old app vs candidate server). step_previous clears the file at its start.
- step_upgraded reads that file: runs verify-upgrade-seed, then says [P18] did NOT run and returns without needing the phone.
- run_acceptance (run.sh) reads it before down and ends a passing run with "NOT as a full upgrade rehearsal"; run_check_steps (staging.sh) says the same. Exit status stays 0 so the candidate can pass.
- No flag: the next release carries the case list, so the skip ends by itself.
## Tried and ruled out
- Re-deriving the skip from the previous tree in later steps or in run.sh: the tree may be stale or missing (another commit, a failure before previous); a marker written by previous is unambiguous.
## Watch out
- The skip path still runs scripts/build/staging-test-phone-check.ts (the origin guard shared with previous-release-android-install.ts via staging-test-phone.ts): without it, the phone step's plain adb install -r would overwrite a beta app and keep its data.
- Read the marker before down: down removes the run directory. A marker whose commit differs from previous-release-commit is ignored (stale run directory), never fatal: run.sh reads it in a command substitution before down.
- Tests that source run.sh alone must also source upgrade.sh (previous_android_skipped_commit lives there).
