---
title: "A library's exit hook can turn a failing Vitest run into exit 0; strip it, and stop the test cluster with your own exit listener"
author: Shlee472
date: 2026-12-07
branch: lshwan/ci-gate
cost: { minutes: 23, tokens: 52143 }
id: l-eff994b6
scope: repo
status: active
replaces: l-951825a8
src: agent
touches:
  - tests/db/postgres-test-cluster.ts
  - tests/tooling/fixtures/vitest-exit-code/setup-fails-after-cluster.ts
  - tests/tooling/fixtures/vitest-exit-code/setup-fails.config.ts
  - tests/tooling/vitest-exit-code.test.ts
---

## Decided
CI gates on Vitest's exit code. Importing embedded-postgres registers async-exit-hook, and its `beforeExit` handler calls process.exit(0). Vitest reports a failed run only by setting process.exitCode = 1 and letting the loop drain, so that exit(0) won, and every failing run under the repo's global setup exited 0. The global setup now:
- imports embedded-postgres only in Postgres mode;
- removes the `beforeExit` and `exit` listeners the import adds;
- registers its own `exit` listener that calls `void cluster.stop()`, removed again by the teardown and the setup's failure path. stop() sends postgres its SIGINT before its first await, so it works inside an exit handler.
The regression tests cover both sides. A failing fixture must exit 1 in SQLite and Postgres mode. When an unhandled rejection forces a hard exit after the cluster starts, the cluster's port must stop accepting connections.

## Tried and ruled out
- Removing only the `beforeExit` listener: the library's `exit` hook then calls gracefulShutdown without a callback, which throws `done is not a function`.
- Removing both hooks with no listener of our own: on a hard exit that skips the teardown (unhandled rejection, start-up error, teardown timeout), postgres stays running.
- A global setup that rejects through a normal await: it does not orphan the cluster, because Vitest still runs the earlier teardowns. Only an unhandled rejection reproduces the orphan.
- `mergeConfig` to narrow a fixture's `include`: it concatenates arrays, so the child ran the whole suite. Spread the config instead.

## Watch out
- Anything loaded in the Vitest main process (global setup, config, reporters) that calls process.exit or hooks beforeExit can hide failures again.
- On a hard exit, stop() never reaches its data-directory removal, so the orphan test runs its child with its own TMPDIR and deletes that directory.
- Tests that edit stored rows must use SQL that both dialects accept. SQLite's json_set failed on Postgres, and the swallowed exit code hid it.

In the code: tests/db/postgres-test-cluster.ts (importEmbeddedPostgres, stopClusterOnExit), tests/tooling/vitest-exit-code.test.ts, tests/tooling/fixtures/vitest-exit-code/, node_modules/async-exit-hook/index.js, node_modules/embedded-postgres/dist/index.js (stop)
