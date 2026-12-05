---
title: "Upgrade rehearsal drives the previous release's iOS app through that release's own iOS acceptance specs"
author: Shlee472
date: 2026-12-05
branch: lshwan/ios-upgrade-rehearsal
cost: { minutes: 33, tokens: 251686 }
id: l-bc25d41d
scope: repo
status: active
src: agent
touches:
  - scripts/device/ios/ios-simulator.ts
  - infra/scripts/staging/upgrade.sh
  - tests/acceptance/upgrade-cases.ts
  - playwright.acceptance-ios.config.ts
  - tests/tooling/staging-upgrade.test.ts
---

## Decided
- The iOS leg of the staging upgrade rehearsal reuses the previous tree's own `npm run test:acceptance:ios` twice: in `previous` with `iosSeedCases` (accounts kept into the same upgrade-accounts JSONL the web and phone seeds use, so the snapshot and `upgraded`'s survival check cover them), and in `upgraded` with `iosPreviousAppCases` against the candidate server. That tree's own global setup builds its iOS app for staging and picks its own simulator, so the shell names no simulator: the device choice stays in each tree's `scripts/device/ios/ios-simulator.ts`.
- Skip rule, extended from the Android one: a previous release whose case list lacks the iOS lists (or has no list at all) has its iOS app skipped, recorded in its own marker file, and the run's last line names which apps were skipped. An unreadable list fails instead of skipping.
- The iOS leg is not skipped by --without-phone, as the ios step is not.
- The candidate's iOS app on the upgraded data is the existing `ios` step, as the phone step is for Android.
- In the code: infra/scripts/staging/upgrade.sh (previous_release_has_ios_cases, skip_previous_release_ios, previous_apps_skipped_note, run_previous_ios_app_cases), tests/acceptance/upgrade-cases.ts (iosSeedCases I08 I09, iosPreviousAppCases I01), playwright.acceptance-ios.config.ts (outputDir per run label).

## Tried and ruled out
- Carrying the iOS native framework into the previous tree like the Android JNI carry: after `npm ci` the installed framework never matches the manifest, and prepare-native-ios.py rebuilds whenever verify fails, so the previous release's iOS native build runs from scratch every rehearsal.
- Carrying the old iOS app's on-device session and drafts into the candidate app: the acceptance fixture erases the simulator and installs a clean app per case, so that needs a non-resetting install mode; left out, as Android's device-only data is.

## Watch out
- Two labelled iOS runs in one tree (seed, then previous-app) share test-results/ unless the config sets outputDir per label; Playwright empties it at each start.
- The previous tree's reports land in that tree's reports/, which the case tracer does not read (it reads the candidate checkout's reports/ only). Same for the Android previous-release runs.
- Every case list is read by a real tsx process in tests/tooling/staging-upgrade.test.ts; under load those steps need more than vitest's 15 s default.
