---
title: "Real Jev only: no synthetic Jev in any harness"
author: Shlee472
date: 2026-10-24
branch: lshwan/real-jev-only
cost: { minutes: 9, tokens: 184466 }
touches:
  - ".github/workflows/check.yml"
  - README.md
  - docs/features/group-categories.md
  - docs/features/model-downloads.md
  - docs/features/transaction-people.md
  - docs/process/environments.md
  - docs/process/exploratory-sessions.md
  - docs/status/beta-readiness.md
  - docs/validation/ios-validation.md
  - ios/App/SpeelyUITests/SpeelyUITests.swift
---

## Decided
- User decision: every harness server (Playwright e2e and compiled configs, device suite, iOS suite, exploratory session server, local acceptance server) uses the real Typesafe Jev with a non-production TYPESAFE_API_KEY. scripts/device/synthetic-jev*.ts and SPEELY_REAL_JEV are gone.
- `requireJevKey(environment, runName)` in scripts/device/jev-key.ts fails a run at once without a key. Entry points (run-session.ts, ios-suite.ts, acceptance-local-server.ts, playwright configs) call it and pass the key down.
- Playwright configs only check the key and leave it out of webServer.env, because webServer inherits process.env and the JSON report records the config.
- tests/device/helpers/test-server.ts stays keyless on purpose: it serves the real-statement spec, and .orca/drops text must never reach Jev.
- Vitest jevFetch doubles and the e2e page.route fault doubles (cancel, quota, retry, delay) stay.

## Tried and ruled out
- An all-dash row for the iOS "no payment in section 2 of 3" fixture: extractionInputs only treats TSV as a table when every row has a digit, so the split collapses. A customer-service notice row with a phone number works.

## Watch out
- CI browser-e2e needs the GitHub secret TYPESAFE_API_KEY. Without it the whole suite refuses to start.
- 7 tests in tests/tooling/exploratory-harness.test.ts fail with "require is not defined in ES module scope" on base HEAD as well. They predate this change.
