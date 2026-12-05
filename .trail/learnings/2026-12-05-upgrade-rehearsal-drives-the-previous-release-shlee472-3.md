---
title: "Upgrade rehearsal drives the previous release's iOS app through its own iOS specs, under a limit derived from its own case timeout"
author: Shlee472
date: 2026-12-05
branch: lshwan/ios-upgrade-rehearsal
cost: { minutes: 1, tokens: 2300 }
id: l-15ff9108
scope: repo
status: active
replaces: l-e944af05
src: agent
touches:
  - infra/scripts/staging/upgrade.sh
  - scripts/device/ios/release-acceptance-simulator.ts
  - tests/acceptance/upgrade-cases.ts
  - playwright.acceptance-ios.config.ts
---

## Decided
- The iOS leg runs the previous tree's own `npm run test:acceptance:ios` twice: seeding in `previous` (accounts kept with the web and phone seeds, so the survival check covers them) and the previous-app case in `upgraded` against the candidate. That tree's global setup builds the app and picks the simulator; the shell names none.
- Skip rule is exactly Android's: skipped only when the previous release has no case list. A list without iOS lists falls back to the candidate's iOS lists, run by the previous tree's own iOS specs. An unreadable list fails.
- The time limit of a previous iOS run is derived, not hand-summed: the build limit plus, per listed case, the previous tree's own `iosCaseTimeoutMs`. Why: a fixed number would stop following the list or the case timeout the first time either changes (review finding). Any failure or timeout erases the acceptance simulator, since a killed run skips its own teardown.
- In the code: infra/scripts/staging/upgrade.sh (ios_cases_tree, previous_ios_case_timeout_seconds, run_previous_ios_cases), scripts/device/ios/release-acceptance-simulator.ts, tests/acceptance/upgrade-cases.ts, playwright.acceptance-ios.config.ts (outputDir per label).

## Tried and ruled out
- Skipping iOS whenever the list lacks iOS cases: wider than Android's rule.
- Carrying the iOS native framework into the previous tree: after `npm ci` it never verifies and prepare-native-ios.py rebuilds, so each rehearsal builds it from scratch.
- Carrying the old iOS app's on-device session and drafts into the candidate app: the fixture erases the simulator per case.

## Watch out
- Two labelled iOS runs in one tree share test-results/ unless outputDir is per label.
- The previous tree's reports land in its own reports/, which the case tracer does not read.
- The simulator release uses the candidate's simulator name.
