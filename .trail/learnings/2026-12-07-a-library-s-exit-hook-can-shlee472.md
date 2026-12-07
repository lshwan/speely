---
title: "A library's exit hook can turn a failing Vitest run into exit 0, so CI passed failing tests"
author: Shlee472
date: 2026-12-07
branch: lshwan/ci-gate
cost: { minutes: 24, tokens: 150846 }
id: l-951825a8
scope: repo
status: active
src: agent
touches:
  - tests/acceptance/coverage-map.md
  - tests/server/api.test.ts
  - tests/db/postgres-test-cluster.ts
  - tests/tooling/fixtures/vitest-exit-code/always-fails.check.ts
  - tests/tooling/fixtures/vitest-exit-code/failing-run.config.ts
  - tests/tooling/vitest-exit-code.test.ts
---

## Decided
CI gates on Vitest's exit code. embedded-postgres registers async-exit-hook when imported, and that hook calls process.exit(0) on `beforeExit`. Vitest reports a failed run only by setting process.exitCode = 1 and letting the loop drain, so the explicit exit(0) won. Every run under the repo's globalSetup exited 0 on failure, in `npm test` and `test:postgres` alike, for as long as the setup imported embedded-postgres. The setup now imports it only in Postgres mode and removes the `beforeExit` and `exit` listeners the import adds; its teardown stops the cluster, and the signal hooks stay.
A regression test spawns Vitest on a deliberately failing fixture under the repo config, in both database modes, and expects exit 1.

## Tried and ruled out
Removing only the `beforeExit` listener: the library's `exit` hook then runs gracefulShutdown with no callback and throws `done is not a function`.
`mergeConfig` to narrow the fixture's `include`: it concatenates arrays, so the child ran the whole suite and hung the test. Spread the config instead.

## Watch out
Anything loaded in the Vitest main process (globalSetup, config, reporters) that calls process.exit or hooks beforeExit can hide failures again; the regression test catches it for the current config.
Tests that edit stored rows must use SQL both dialects accept: SQLite's json_set failed on Postgres and the swallowed exit code hid it.

In the code: tests/db/postgres-test-cluster.ts (importEmbeddedPostgres), tests/tooling/vitest-exit-code.test.ts, tests/tooling/fixtures/vitest-exit-code/, node_modules/async-exit-hook/index.js
