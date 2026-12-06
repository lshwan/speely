---
title: "Every state-changing route is named with its checkpoint in a server test that uses the staging tracer's own rule"
author: Shlee472
date: 2026-12-06
branch: lshwan/checkpoint
cost: { minutes: 23, tokens: 254261 }
id: l-30f89fb1
scope: repo
status: active
src: agent
touches:
  - scripts/operations/staging/acceptance-flows.ts
  - server/telemetry/server-logger.ts
  - tests/server/server-logger.test.ts
  - server/account/deletion-receipts.ts
  - server/account/password-recovery-api.ts
  - server/account/routes.ts
  - server/diary/routes.ts
  - server/telemetry/log-records.ts
  - tests/server/device-erasure-api.test.ts
  - tests/server/request-telemetry.test.ts
---

## Decided
The staging tracer flags any mutating /api route answering below 400 with no event besides http.request. Instead of waiting for staging, a Vitest test lists every route createApp registers, applies the tracer's exported expectedCheckpoint, and requires each such route in a table of its checkpoint events (typed by BusinessEvent). Idempotent repeats and "nothing to do" success paths need a checkpoint too (already_linked, consent.already_granted, recovery not_eligible/cooldown, design.reviewed).
The checkpoint flow test attributes each business event to the next http.request line, relying on awaited, sequential app.inject calls (handlers log before the onResponse request line).

## Tried and ruled out
Fastify 5 has no route list after ready, and printRoutes prints a tree even with commonPrefix false. The test mocks 'fastify' (default and named export) to add an onRoute hook at construction.
Grouping events by their `operation` field: in a test without startTracing the lines have no `operation`, so every request looked silent.

## Watch out
A staging gap in a "rebuilt" line on the previous-release server is the old release's missing log, not the candidate's: check the event exists at the previous release commit before fixing. The table proves routes are named, not that every path emits; add a behaviour test in request-telemetry.test.ts for each new success path.

In the code: tests/server/state-change-checkpoints.test.ts, scripts/operations/staging/acceptance-flows.ts (expectedCheckpoint), server/telemetry/log-records.ts.
A generic Jev double answering 0.9 to every noul makes the design guard refuse (otherPurpose must stay low), so that step answers 422 and drops out of the success set; the flow test now requires every step to answer below 400 to catch this.

In the code: tests/server/state-change-checkpoints.test.ts (answeredRequestsOf, declinedNouls), domain/jev-design-guard.ts (isDesignRequest).
