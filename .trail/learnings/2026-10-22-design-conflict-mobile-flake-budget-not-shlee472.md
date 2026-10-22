---
title: "Design-conflict mobile flake: budget, not raster or IDB"
author: Shlee472
date: 2026-10-22
branch: lshwan/flaky-tests-design-conflict
cost: { minutes: 23, tokens: 97694 }
touches:
  - tests/e2e/design-conflict.spec.ts
  - tests/server/backup.test.ts
  - tests/server/request-telemetry.test.ts
---

## Decided
- design-conflict.spec.ts uses multiContextTimeoutMs (two app pages on one slot). The CI failure was a 45 s test timeout (51.9 s vs 6-8 s norm), with time spread over ordinary steps.
- The second page's reports/ screenshot is viewport-size. Full-page on mobile cost ~3 s per run under load (A/B, 30 runs each).
- The backup operator test runs the production boot until it exits: the boot takes 2.2-5.2 s under CPU load, so a fixed subprocess timeout kills it.
- request-telemetry fakes only `Date` and advances it a fixed step, so `sessionAgeSeconds` is exact however slow the host is.

## Tried and ruled out
- deviceScaleFactor 3 vs 1 (software raster cost): no difference at 24 burners.
- IndexedDB or encryption in prepareDesignSave: plain AES-GCM with no key stretching. Live refresh never touches designConflict or notice.
- Re-read GET after the 409: it returns in under 10 ms. The delay is in the renderer's main thread (heartbeat gaps up to 5.6 s, long tasks up to 2.9 s at 24+ burners on 8 cores).

## Watch out
- At 11x CPU oversubscription, about 1 in 10 local-choice runs still fails a default 5 s expect right after a save. That expect budget is suite-wide and was deliberately left alone.
- core.spec.ts:945 (PR #54, desktop): a click waited 40 s for "stable" while no frames were produced, after only 5 s of fast steps. It looks like a renderer frame stall; load is ruled out for the first 5 s. Cause still open.
