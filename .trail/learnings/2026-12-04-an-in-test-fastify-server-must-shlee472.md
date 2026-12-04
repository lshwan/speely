---
title: "An in-test Fastify server must destroy its connections on close, or a browser's unused sockets hang the test"
author: Shlee472
date: 2026-12-04
branch: lshwan/restore-e2e-flake
cost: { minutes: 18, tokens: 147835 }
id: l-bfad8860
scope: repo
status: active
src: agent
touches:
  - tests/e2e/ledger-consequences.spec.ts
  - server/index.ts
  - tests/e2e/shell-update.spec.ts
---

## Decided
- The backup-restore e2e flaked on hosted Linux CI (45 s timeout) because every step passed by ~9 s and then `app.close()` on the in-process restored server waited ~36 s. Chromium keeps sockets to that server that it opened but never sent a request on (late binding / preconnect during a burst of parallel API calls). Node counts a connection with no request yet as active, not idle, so Fastify's default close (`forceCloseConnections: 'idle'`) waits on it until Chromium drops it or headersTimeout expires.
- Fix in the test: a `preClose` hook that calls `app.server.closeAllConnections()`. preClose runs right before `server.close()` with no event-loop turn between, so no new socket can slip in.

## Tried and ruled out
- Wider timeout or retry: the test body is fast (5-8 s); the wait is unbounded teardown, not slow work.
- Reproducing on macOS under 10 CPU burners: 30/30 passed with 0 unused sockets. Linux Chromium is where it shows. Injecting one raw `net.connect` socket that sends nothing reproduces the exact CI failure deterministically.

## Watch out
- Any test that starts a Fastify/http server a live page talks to needs closeAllConnections on teardown (shell-update.spec.ts already does).
- server/index.ts's SIGTERM path awaits `app.close()` the same way, so a browser's unused socket can delay shutdown until the platform kills it, skipping tracing/categorization flush. Not fixed here.
- How to read it from a CI trace: test.trace step times show the body ending long before the timeout; in *-trace.network, `_serverPort` plus `timings.connect == -1` on a request whose connection never carried an earlier request reveals pre-opened sockets.

In the code: tests/e2e/ledger-consequences.spec.ts (restored backup test, preClose hook), tests/e2e/shell-update.spec.ts startHost, server/index.ts shutdown.
