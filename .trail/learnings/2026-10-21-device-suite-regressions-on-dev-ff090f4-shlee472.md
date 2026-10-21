---
title: "Device suite regressions on dev ff090f4: stale Jev quota spec and openSettings race"
author: Shlee472
date: 2026-10-21
branch: lshwan/device-regressions
cost: { minutes: 6, tokens: 110697 }
touches:
  - tests/device/helpers/account-screens.ts
  - tests/device/jev.spec.ts
  - tests/e2e/table-category.spec.ts
  - tests/server/jev-category.test.ts
  - server/model/jev-client.ts
  - domain/retry-after.ts
---

## Decided
- tests/device/jev.spec.ts quota test was stale, not an app bug: #18 replaced the 500-merchant category limit with the shared per-account Jev budget (`jevAccountDailyRequestLimit`, 1500 requests, server/model/jev-client.ts) and the message '오늘의 Jev 사용 한도에 도달했어요. 직접 입력하거나 내일 다시 시도하세요.'. The spec now imports the constant instead of copying a number.
- openSettings (tests/device/helpers/account-screens.ts) waits for whichever settings button is visible ('설정 열기' on mobile, '설정' on desktop) via or()+filter({visible:true}).
- Browser coverage of the quota refusal: 'quota' scenario in tests/e2e/table-category.spec.ts; server test asserts the exact 429 body and no Retry-After.

## Tried and ruled out
- Suspecting #20/#21/#22 for the quota failure: jev-client only lost its lazy CREATE in #20. The status "Jev 분류 제안 중 · 0/3" then "element(s) not found" meant the suggestion succeeded, not hung.
- A renamed settings button: '설정 열기' is unchanged since d4ae330.

## Watch out
- A 429 that carries Retry-After is rewritten by the client (domain/retry-after.ts) into "요청이 잠시 많아졌어요…", so the quota refusal must stay header-free to show its own text.
- Never choose a locator with a non-waiting isVisible() right after phone.relaunch(): the WebView may not have rendered yet.
- Device specs that hard-code server limits go stale when PRs merge after the device run; import the server constant.
