---
title: Flaky e2e and backup tests under a loaded CI host
author: Shlee472
date: 2026-10-22
branch: lshwan/flaky-tests
cost: { minutes: 80, tokens: 390504 }
touches:
  - scripts/operations/backup.ts
  - tests/e2e/transaction-response-loss.spec.ts
  - tests/server/backup-retention.test.ts
  - tests/server/backup.test.ts
  - tests/e2e/zz-tx-before-fix.spec.ts
---

## Decided
- transaction-response-loss: the test left its `page.route` active through the final reload. Any active Playwright route disables the HTTP cache and holds every request for the matcher, so a Vite dev reload refetches ~150 modules uncached (CI trace: 0×304) and can stall for 40 s under load. Unroute as soon as the route has done its job.
- Backup tests: `expect(buffer).toEqual(buffer)` on ~200 KB files costs ~800 ms per call in Vitest (element-wise deep equality); use `expect(a.equals(b)).toBe(true)`. The backup CLI loads restore-reconciliation (Store → server + OpenTelemetry, ~3 s under load) only for `reconcile`.
- To read a CI e2e failure: download the browser-test-results artifact, unzip trace.zip, and compare per-call before/after times, screencast frames per pageId and network status (200 vs 304) per page load. reports/browser-results.json gives each test's parallelIndex (slot) and start time.
## Tried and ruled out
- Vite dep re-optimization in the shared cache (cold and warm cache, workbook worker spec): logs "Hash is consistent"; no re-optimize.
- Vite's watcher reacting to .cache/e2e SQLite or reports/ writes: it sees them but reports "no modules matched" (no-op).
- The app burning CPU while idle (~0 ms of renderer task time in 5 s) and plain CPU burners alone (reloads 2–5 s even at load 219).
- Background-tab visibility right after a full-page mobile screenshot: both tabs report visible with rAF firing when sampled once.
## Watch out
- design-conflict (mobile only, ~1 in 20 under load): the second tab gets no animation frames for 10+ s while the test drives the first tab, so Playwright's stable checks and assertions on it stall. Unresolved; next step is measuring rAF rates per tab and trying bringToFront.
- Every app boot briefly renders the `.ledger-unavailable` alert screen (the `ledgerLoading` effect runs after the first render with `me`). `waitForLedger` can catch that flash and throw.
- macOS lacks `timeout`; in zsh, `$var` holding several arguments needs `${=var}` to word-split.
