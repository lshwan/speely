---
title: "Android session cookie loss, App Link host and per-account rate limit"
author: Shlee472
date: 2026-10-20
branch: lshwan/mvp-gaps
cost: { minutes: 30, tokens: 334562 }
touches:
  - app/App.tsx
  - app/ledger/live-refresh.ts
  - app/ledger/useLiveRefresh.ts
  - app/native/app-visibility.ts
  - tests/client/app-visibility.test.ts
  - tests/client/live-refresh.test.ts
  - tests/e2e/live-refresh.spec.ts
  - scripts/build/native-debug.ts
  - scripts/build/native-release.ts
  - scripts/build/native-web-origin.ts
---

## Decided
- Signed-in requests are rate-limited per account (`server/rate-limit-keys.ts`, 300/min across devices); anonymous ones per client address (180/min). Credential and recovery routes pass `addressRateLimit(n)` so extra accounts never buy extra attempts. The key generator reads `request.userId`, which works because `@fastify/rate-limit` adds its hook per route, after the app-wide session `onRequest` hook.
- The Android App Link host comes from `.cache/native-web-origin`, written by `scripts/build/native-{debug,release}.ts` only after an Android `cap sync` succeeds, with the same origin baked in as `VITE_PUBLIC_WEB_ORIGIN`. Without it the filter names `app-links.invalid`, so links stay in the browser instead of opening an app that would drop the token.
- Live sync is visibility + 30 s polling (`app/ledger/live-refresh.ts`); `refresh` takes a `DesignRefresh` union, and the live path applies another device's saved design only while nothing is being edited.

## Tried and ruled out
- Adding a `CookieManager.flush()` plugin after sign-in for the "quick kill loses the session" gap: Capacitor 7's `CapacitorCookieManager.put` already calls `setCookie` + blocking `flush()` for every CapacitorHttp Set-Cookie before the reply reaches JS (`CapacitorCookies` is always registered; `enabled` only gates the JS `document.cookie` patch). The cause is unknown and needs a phone diagnosis.

## Watch out
- `android/gradlew assembleDebug` in a fresh worktree needs `npx cap sync android` (a placeholder `dist/index.html` is enough) and `.cache/native-android-ready` (copy it from the main checkout; the verify script checks hashes). A background `gradlew …; echo $?; tail` reports tail's exit code, not Gradle's.
