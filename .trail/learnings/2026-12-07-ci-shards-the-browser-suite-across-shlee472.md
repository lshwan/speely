---
title: CI shards the browser suite across parallel jobs; registration limits stay on and more server slots spread them
author: Shlee472
date: 2026-12-07
branch: lshwan/ci-e2e-budget
cost: { minutes: 8, tokens: 125105 }
id: l-7269e9d3
scope: repo
status: active
replaces: l-a4a97b
src: agent
touches:
  - ".github/workflows/check.yml"
  - playwright.config.ts
  - tests/e2e/helpers/e2e-servers.ts
  - tests/e2e/helpers/registration.ts
  - tests/e2e/helpers/route-budget.ts
---

## Decided
- Supersedes the 2026-10-19 "E2E wall time is bound by the registration rate limit" learning; its slot design still holds and is restated below.
- On 2026-12-07 browser-e2e hit its 30-minute limit on hosted runners: 538 tests on 2 slots, with ~42% of test time spent honoring /api/auth/register Retry-After (10/min per IP, per slot). The repo is public, so hosted runners are free, parallel and 4-vCPU. CI now runs a 4-shard matrix (`--shard=N/4`), 4 slots per shard (16 slots), and one aggregate job keeps the `browser-e2e` check name: it merges the shards' blob reports and fails unless every shard succeeded.
- Throughput scales with slot count because the registration budget is per slot; shards and workers are the lever, not the limit.
- Each Playwright worker owns a slot (tests/e2e/helpers/e2e-servers.ts): its own API port, Vite dev port, SQLite DB and rate-limit budget.

## Tried and ruled out
- Raising or disabling the server rate limit for tests: the team keeps production limits on in e2e (tests/e2e/helpers/registration.ts).
- Keeping one job and only raising its timeout: every new spec moves the cliff.
- A per-slot Vite cacheDir, and serving the built bundle instead of Vite dev (specs import source modules by URL).

## Watch out
- Use SPEELY_E2E_WORKERS, not `--workers`: a worker index beyond the started slots throws. SPEELY_E2E_PORT / SPEELY_E2E_API_PORT move the port ranges; e2e-servers.ts refuses bases that land on reserved ports.
- Traces are in the per-shard `browser-test-results-shard-N` artifacts; the merged `browser-test-results` holds only the merged JSON and HTML. `parallelIndex` in the merged JSON repeats across shards, so it no longer identifies a slot on its own.
- The blob reporter is added only when `CI` is set; merge-reports runs without the repo config (which refuses to load without TYPESAFE_API_KEY).
- The aggregate uses `!cancelled()`, not `always()`, so a superseded run does not spend a job.
- Keep Vite's default cacheDir and list runtime-discovered deps (workers) in optimizeDeps.entries; registerWithRetry and helpers/route-budget.ts wait on tight budgets; a new spec on a tight per-route limit needs its own wait.

In the code: .github/workflows/check.yml (browser-e2e-shard, browser-e2e), playwright.config.ts (shardReporters), tests/e2e/helpers/e2e-servers.ts, tests/e2e/helpers/registration.ts, tests/e2e/helpers/route-budget.ts.
