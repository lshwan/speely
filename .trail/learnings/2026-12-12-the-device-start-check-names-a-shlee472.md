---
title: "The device start check names a screen only when that screen itself is visible, and waits through erasure and remounts"
author: Shlee472
date: 2026-12-12
branch: lshwan/start-screen
cost: { minutes: 6, tokens: 99063 }
id: l-b26aba56
scope: repo
status: active
src: agent
touches:
  - tests/device/helpers/account-screens.ts
  - tests/tooling/device-start-recovery.test.ts
---

## Decided
The start-screen wait polls one read at a time and returns ledger, sign-in form or connection error only when that screen's own locator is visible; the account erasure screen ("계정을 삭제했습니다"), a remount or loading is read through until the 30 s bound, and the timeout error names the screen last read. This closes the open follow-up from the 2026-12-10 recorder learning: a remount between the wait and the reads no longer reads as a connection error.

## Tried and ruled out
A timing-based test (a page that flips its screen after N ms): the race window between Playwright's visibility wait and the next read is a few ms, so it never reproduces reliably. The deterministic test wraps the Page and its locators in a Proxy that changes the screen at the helper's first isVisible read; a Locator's `.or()` bypasses the proxy, which is exactly why the old wait-then-read code misread it.

## Watch out
The "never settles" test sleeps through the full 30 s bound (npm test is ~30 s slower for that file); its expected message hard-codes 30000, so changing the bound changes that test too.

In the code: tests/device/helpers/account-screens.ts (waitForStartScreen, readShownScreen); tests/tooling/device-start-recovery.test.ts (pageErasingOnFirstRead).
