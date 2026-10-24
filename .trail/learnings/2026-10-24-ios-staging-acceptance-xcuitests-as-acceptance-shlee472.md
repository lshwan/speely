---
title: "iOS staging acceptance: XCUITests as acceptance cases"
author: Shlee472
date: 2026-10-24
branch: lshwan/ios-acceptance
cost: { minutes: 16, tokens: 328651 }
touches:
  - docs/process/environments.md
  - infra/README.md
  - infra/scripts/staging.sh
  - infra/scripts/staging/steps.sh
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - package.json
  - scripts/device/ios/ios-simulator.ts
  - scripts/device/ios/ios-suite.ts
  - scripts/device/ios/xcode-tests.ts
  - tests/acceptance/README.md
---

## Decided
- iOS joins the staging run as the `ios` step (after `phone`, required, not skipped by --without-phone): `npm run test:acceptance:ios` = playwright.acceptance-ios.config.ts. Global setup (tests/acceptance/helpers/ios-global-setup.ts) erases/boots its own simulator `Speely_iOS_Acceptance` and builds the checkout's app once with only SPEELY_API_ORIGIN = the staging URL (shared build: scripts/device/ios/ios-app-build.ts, also used by ios-suite.ts).
- Each [Inn] case extends the acceptance fixtures (account registry, Resend addresses, cleanup), installs a clean app, runs one existing XCUITest method, then checks the account's records through the API (ports of the local SQLite verifiers).
- The case account reaches the XCUITest via xcodebuild's TEST_RUNNER_<NAME> forwarding (SPEELY_ACCEPTANCE_EMAIL/PASSWORD/CHANGED_PASSWORD); the Swift tests fall back to their old local values, so the local suite is unchanged.
- Cases needing a fixture in front of a local server (conflicts, lost responses, delays, remote erasure, extraction failure, crypto key test) stay in the local iOS suite.

## Tried and ruled out
- Template-literal test titles (`[${id}]`) for the file cases: acceptance-coverage.test.ts only finds literal `test('[Inn] …'` ids. Ranges like [I10]–[I17] in the map don't count the ids in between either.
- `@example.test` addresses on staging: registration mails them through Resend; use the mailbox's resend.dev test recipients.

## Watch out
- Playwright `--list` skips globalSetup, so listing the iOS specs never builds.
- The acceptance build and the local iOS suite share ios/App and .cache/ios-build: never run both at once.
- Running prettier on docs/process/environments.md re-lays its table and frontmatter; edit it by hand.
