---
title: "Device test log selection: run-created ids, phone model only counts"
author: Shlee472
date: 2026-10-22
branch: lshwan/device-logs
cost: { minutes: 33, tokens: 91538 }
touches:
  - scripts/device/device-test-logs.ts
  - scripts/device/run-log-records.ts
  - tests/device/helpers/server-records.ts
  - tests/tooling/run-log-records.test.ts
  - tests/device/helpers/phone-session.ts
  - tests/device/helpers/test-ledger.ts
  - playwright.device.config.ts
---

## Decided
- This supersedes the selection part of "Device test server records and the capture issuer failure". Following the device-cloud-logs rule (PR #45), a test's records are never selected by its window alone, on the suite's own server as well as in Cloud Logging. Seeds are: a trace id the web device saw (at any time), or, inside the test's window, an account or ledger id the run's ledgers hold. Every record sharing a trace with a seed is added.
- Run-created ids, not just the test's own: phone-only tests (android-statements, backup on the restored server) reuse an account an earlier test created, and phone requests carry no observable trace. Each test still annotates only its new ids (`created-ids`); scripts/device/device-test-logs.ts unions them across the report.
- A phone model in a load-balancer user agent names many phones, so it never seeds. Those requests are kept only through a linked trace; the rest are counted per test ("unlinked <model> requests"), never copied.

## Tried and ruled out
- Seeding by phone-model user agent, with account-id expansion: it pulled other production users' server records in through their traces.
- Created ids diffed per test only: phone-only tests on an earlier account got empty extracts.
- Padding each test's window by the query's clock-skew grace: back-to-back tests on the run's accounts shared records.

## Watch out
- An account created and deleted inside one test is in neither ledger snapshot; its records arrive only through shared traces.
