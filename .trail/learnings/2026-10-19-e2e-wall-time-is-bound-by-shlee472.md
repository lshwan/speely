---
title: E2E wall time is bound by the registration rate limit
author: Shlee472
date: 2026-10-19
branch: lshwan/e2e-speed
cost: { minutes: 8, tokens: 148182 }
touches:
  - ".github/workflows/check.yml"
  - playwright.config.ts
  - tests/e2e/account-deletion.spec.ts
  - tests/e2e/core.spec.ts
  - tests/e2e/deletion-restart.spec.ts
  - tests/e2e/design-save-restart.spec.ts
  - tests/e2e/device-erasure.spec.ts
  - tests/e2e/helpers/e2e-database.ts
  - tests/e2e/helpers/local-only-requests.ts
  - tests/e2e/import-draft-isolation.spec.ts
---

## Decided
- CI e2e (~33 min) was dominated by `/api/auth/register` being limited to 10/min per IP: with one shared server, ~29 tests each sat 17-39s honoring Retry-After (about half the run). Parallelism only helps with more server instances, so each Playwright worker now owns a slot (tests/e2e/helpers/e2e-servers.ts): its own API port, Vite dev port, SQLite DB and rate-limit budget. Config maps TEST_PARALLEL_INDEX to the slot; specs use e2eOrigin()/e2eDatabasePath() instead of literal 127.0.0.1:4173.
- CI runs e2e as its own job (both projects, 4 workers). The self-hosted runner takes one job at a time, so a desktop/mobile x shard matrix would only queue legs and repeat setup; shard again (`--project` + `--shard`) only when several runners exist.
## Tried and ruled out
- A per-slot Vite cacheDir (see Watch out).
- Serving the built bundle instead of Vite dev: 25 specs `import('/app/...ts')` source modules in the page, which only Vite dev can serve.
- Raising or disabling the server rate limit for tests: the team keeps production limits on in e2e (tests/e2e/helpers/registration.ts).
## Watch out
- Use SPEELY_E2E_WORKERS, not `--workers`: a worker index beyond the started slots throws. SPEELY_E2E_PORT / SPEELY_E2E_API_PORT move the port ranges (defaults 4273+/8888+, CI 14273+/18888+). e2e-servers.ts refuses any base whose slots land on a port another tool owns (4180-4183 beta incl. the S24's adb-reverse target, emulator 5554-5585, 8791 test:device, 18791 eval-table-http, ...); add new fixed ports there.
- Supersedes the CI port and sweep notes in 2026-10-19-ci-runs-on-the-self-hosted-shlee472.md: CI e2e uses SPEELY_E2E_PORT=14273 / SPEELY_E2E_API_PORT=18888 (not 14173/18788), and the cleanup step sweeps base..base+SPEELY_E2E_WORKERS-1 (the browser-e2e job's slot count), not base..base+7.
- Helpers shared with playwright.compiled.config.ts (registration, budget probes) must address `test.info().project.use.baseURL`, not e2eOrigin(): that suite runs against local-beta on 4186.
- Keep Vite's default cacheDir: stored-model-output.spec.ts imports `/node_modules/.vite/deps/react.js` by URL, so a per-slot cacheDir breaks it. The shared cache only stays safe while start-up optimization is complete: any dependency Vite discovers at runtime is re-optimized into the shared deps directory while the other slots serve from it. That bit in CI: `xlsx`, imported only from app/import/workbook.worker.ts (the scanner does not follow `new Worker(new URL(...))`), left a worker on a different `?v=` hash than its page. vite.config.ts lists `app/**/*.worker.ts` in optimizeDeps.entries; a run that logs "dependency optimized" has a new runtime-discovered dependency to add.
- Slot readiness waits for `/node_modules/.vite/deps/react.js`, so slot 0 finishes the start-up optimization before the next slot starts.
- fullyParallel is on: core.spec.ts (27 tests) run file-serially was the long pole, throttled inside its one slot.
- transaction-conflict and transaction-response-loss still send origin 127.0.0.1:4173 literally; every slot accepts it via fixedSpecOrigin.
- Faster parallel slots drain other budgets too: without the old registration stalls, request-heavy tests pack into one slot's minute window. registerWithRetry (every sign-up path) waits when the 180/min global budget is below 60, and the erasure specs wait on /api/account/deletion-result's 20/min in a beforeEach (helpers/route-budget.ts). A new spec that leans on a tight per-route limit needs its own wait.
