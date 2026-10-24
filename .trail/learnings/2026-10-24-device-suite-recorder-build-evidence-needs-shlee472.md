---
title: "Device suite recorder: build evidence needs the repository top level"
author: Shlee472
date: 2026-10-24
branch: lshwan/suite-record-root
cost: { minutes: 3, tokens: 73157 }
touches:
  - scripts/device/suite-runs.ts
  - tests/device/helpers/suite-run-reporter.ts
  - tests/tooling/staging-same-commit-gate.test.ts
  - playwright.device.config.ts
  - scripts/build/web-build-evidence.ts
---

## Decided
- Playwright's `config.rootDir` is the test directory (`tests/device` for playwright.device.config.ts), not the repo root. `installedApkMismatch` (tests/device/helpers/suite-run-reporter.ts) resolves `repositoryTopLevel` (scripts/device/suite-runs.ts, `git rev-parse --show-toplevel`) from whatever directory it gets, then verifies web and Android build evidence against that.
- The git-based steps (`readSuiteCheckout`, `recordSuiteRun`, `suiteRunsDirectory`) stay on rootDir: git works from any subdirectory, porcelain status paths are relative to the repo root, and the common dir is requested absolute.

## Tried and ruled out
- Changing the iOS suite and the eval-*/verify-* scripts: they use `process.cwd()` defaults, `npm run` sets that to the package root, and their other paths are relative to cwd too. That's a consistent assumption, not this bug.

## Watch out
- `verifyRecordedWebBuildEvidence` / `verifyRecordedAndroidBuildEvidence` take a root and hash paths relative to it. Pass a subdirectory and they fail with ENOENT (`scandir '<dir>/app'`), and the reporter turns that into "the installed APK was not shown to be built from this tree" — it looks like an APK mismatch, not a path bug.
- The trail graph does not index scripts/build/web-build-evidence.ts or native-build-evidence.ts; use `trail grep` on them.
