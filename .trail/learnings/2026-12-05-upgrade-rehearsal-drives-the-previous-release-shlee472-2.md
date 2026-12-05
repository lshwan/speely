---
title: "Upgrade rehearsal drives the previous release's iOS app through that release's own iOS acceptance specs, bounded in time"
author: Shlee472
date: 2026-12-05
branch: lshwan/ios-upgrade-rehearsal
cost: { minutes: 44, tokens: 76341 }
id: l-e944af05
scope: repo
status: active
replaces: l-bc25d41d
src: agent
touches:
  - docs/process/environments.md
  - infra/README.md
  - infra/scripts/staging/common.sh
  - infra/scripts/staging/run.sh
  - infra/scripts/staging/upgrade.sh
  - playwright.acceptance-ios.config.ts
  - tests/acceptance/coverage-map.md
  - tests/acceptance/upgrade-cases.ts
  - tests/tooling/ios-acceptance.test.ts
  - tests/tooling/staging-run-phases.test.ts
---

## Decided
- The iOS leg reuses the previous tree's own `npm run test:acceptance:ios` twice: in `previous` with `iosSeedCases` (accounts kept in the same upgrade-accounts JSONL, so snapshot and survival check cover them) and in `upgraded` with `iosPreviousAppCases` against the candidate. That tree's global setup builds its iOS app and picks its simulator; the shell names none.
- Skip rule is exactly Android's (orchestrator review): skipped only when the previous release has no case list at all. A list without the iOS lists falls back to the candidate's iOS lists, still run by the previous tree's own iOS specs (every tree with a case list already has the iOS specs). An unreadable list fails.
- Each previous iOS run is bounded by `previous_release_ios_timeout_seconds` (8400 s: the 45 min Android build budget plus two cases at their Playwright timeout). On a timeout or failure the acceptance simulator is erased, because a killed run skips its own teardown.
- The iOS leg is not skipped by --without-phone. The candidate's iOS app meets the upgraded data in the existing `ios` step.
- In the code: infra/scripts/staging/upgrade.sh (ios_cases_tree, run_previous_ios_cases, skip_previous_release_ios, previous_apps_skipped_note), common.sh (the limit), scripts/device/ios/release-acceptance-simulator.ts, tests/acceptance/upgrade-cases.ts (I08 I09 seed, I01 previous app), playwright.acceptance-ios.config.ts (outputDir per run label).

## Tried and ruled out
- Skipping iOS whenever the list lacks iOS cases: wider than Android's rule; the orchestrator asked for the fallback instead.
- Carrying the iOS native framework into the previous tree like the Android JNI carry: after `npm ci` the installed framework never matches the manifest and prepare-native-ios.py rebuilds, so the iOS native build runs from scratch every rehearsal.
- Carrying the old iOS app's on-device session and drafts into the candidate app: the fixture erases the simulator and installs clean per case. Left out, as for Android.

## Watch out
- Two labelled iOS runs in one tree share test-results/ unless the config sets outputDir per label.
- The previous tree's reports land in its own reports/, which the case tracer does not read (Android's previous runs too).
- The simulator release uses the candidate's simulator name; a future release that renames it would leave the old name's simulator booted after a killed run.
- Case lists are read by real tsx processes in the staging-upgrade tests; under load those describes need their 60 s timeout.
