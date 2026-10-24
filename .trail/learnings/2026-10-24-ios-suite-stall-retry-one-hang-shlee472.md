---
title: "iOS suite stall retry: one hang rule shared with staging"
author: Shlee472
date: 2026-10-24
branch: lshwan/ios-suite-stall-retry
cost: { minutes: 8, tokens: 180332 }
touches:
  - docs/validation/ios-validation.md
  - infra/README.md
  - scripts/device/ios/ios-suite.ts
  - scripts/device/ios/xcode-test-verdict.ts
  - tests/tooling/ios-suite-stall-retry.test.ts
  - scripts/device/suite-runs.ts
  - tests/acceptance/README.md
  - tests/acceptance/helpers/ios-acceptance-test.ts
  - tests/tooling/ios-acceptance.test.ts
  - tests/tooling/staging-same-commit-gate.test.ts
  - scripts/device/ios/ios-suite-stall-retry.ts
---

## Decided
- The hang rule lives once in scripts/device/ios/xcode-test-verdict.ts (moved from tests/acceptance/helpers/ios-test-verdict.ts); the local suite and the staging iOS acceptance both use it. A stall = the XCTest allowance overrun is the only recorded failure AND the xcodebuild log has >= 3 "App animations complete notification not received" (each is a 60 s idle wait XCTest abandoned), or xcodebuild ran past its wall clock. This tightened staging's earlier allowance-only rule.
- Local bounds (scripts/device/ios/ios-suite-stall-retry.ts): 2 attempts per case, at most 2 retried cases per run; a stall past either fails the case. The decision is pure (decideStallRetry) and tested on synthetic logs.
- Before a retry the case directory is renamed to `<case>.stalled-attempt-N` (log, xcresult, server.log, SQLite kept) and the suite simulator is erased and rebooted via prepareSuiteSimulator; runCase reinstalls the app.
- The same-commit gate record gains optional `stallRetried`; a pass after a bounded retry records as passed.

## Tried and ruled out
- Allowance overrun alone as the hang signal: a slow test or one that also failed an assertion would be retried.
- Writing a second copy of the verdict under scripts/: tests import scripts, not the other way round, so the shared module moved into scripts/.

## Watch out
- In real stalled runs (reports/ios-suite/1792858439443 etc.) the xcresult failure is only "Test exceeded execution time allowance of 15 minutes"; the log line is localized ("15분") but keeps the English phrase.
- An assertion-failed run's xcresult failure is "XCTAssertTrue failed" with an `error: -[...]` log line and no idle notices; continueAfterFailure = false, so an assertion ends the test before any overrun.
- npm run format:check needs the pinned ruff in .cache/format-tools; a fresh worktree lacks it (prettier part still reports).
