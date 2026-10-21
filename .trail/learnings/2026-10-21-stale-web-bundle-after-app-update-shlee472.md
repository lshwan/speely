---
title: "Stale web bundle after app update: offline-shell service worker"
author: Shlee472
date: 2026-10-21
branch: lshwan/sw-stale-bundle
cost: { minutes: 16, tokens: 164011 }
touches:
  - app/main.tsx
  - app/offline/offline-shell.ts
  - app/offline/shell-worker-names.ts
  - scripts/build/offline-shell-plugin.ts
  - tests/tooling/offline-shell-worker.test.ts
  - scripts/build/native-release.ts
  - tests/client/offline-shell.test.ts
  - tests/e2e/shell-update.spec.ts
  - index.html
---

## Decided
- Cause: native-release built with `--mode production`, so the APK registered the offline-shell worker at https://localhost; that worker served index.html cache-first and only activated after every client closed, so an update ran on the second launch.
- Web worker: shell document network-first (3 s timeout, cache fallback; with no cache it waits for the network); hashed assets cache-first; activation still waits for open tabs (eval-shell-update asserts unsaved input survives).
- Native builds (`--mode native-*`, release now `native-release`) emit a kill-switch worker: skipWaiting, delete `speely-shell-*` caches, unregister, navigate controlled windows. The app never registers on native (runtime `Capacitor.isNativePlatform()`) and removes any leftover worker, reloading once.
- Worker path and cache prefix live in app/offline/shell-worker-names.ts; plugin and app import it.

## Tried and ruled out
- Fixing it only in page code: on the first launch after an update the OLD cached JS runs, so only the new worker script (fetched by the old code's register()/navigation update check) acts early enough.
- `fetch(navigationRequest, { signal })` for the timeout: Chrome throws when re-initialising a navigate-mode Request; race a timer instead.

## Watch out
- Web users who still have the legacy cache-first worker get one more stale launch during the transition.
- Tests keep literal 'speely-shell-' / '/speely-sw.js' on purpose: they are the names fielded builds wrote.
