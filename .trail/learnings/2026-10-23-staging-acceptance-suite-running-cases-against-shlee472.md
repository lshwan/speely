---
title: "Staging acceptance suite: running cases against a deployed URL"
author: Shlee472
date: 2026-10-23
branch: lshwan/acceptance-suite
cost: { minutes: 64, tokens: 709322 }
touches:
  - package.json
  - playwright.acceptance-phone.config.ts
  - playwright.acceptance.config.ts
  - scripts/build/acceptance-android.ts
  - scripts/regression/acceptance-local-server.ts
  - tests/acceptance/README.md
  - tests/acceptance/coverage-map.md
  - tests/acceptance/helpers/acceptance-target.ts
  - tests/acceptance/helpers/acceptance-test.ts
  - tests/acceptance/helpers/account-api.ts
---

## Decided
- The acceptance suite (tests/acceptance, playwright.acceptance*.config.ts) takes the target only from SPEELY_ACCEPTANCE_BASE_URL, parsed once in the config and passed to the fixtures as the worker option `acceptanceTarget`. speely.app and www.speely.app are refused. Plain HTTP is accepted only for http://localhost:<port>.
- Mail on a deployment is read back through Resend's API (full-access key), sent to delivered+acceptance-<uuid>@resend.dev. Locally, the capture-mail outbox is used instead.
- Each case's accounts are deleted through the API in fixture teardown, pass or fail. Cases wait for the per-address rate budget instead of turning limits off.
- The phone cases need an APK with the staging origin built in (scripts/build/acceptance-android.ts calls native-debug.ts). Global setup refuses any other installed origin, and no adb reverse is used.

## Tried and ruled out
- http://127.0.0.1 for the local production-mode server: production sets a Secure session cookie, and Playwright's API client sends it over plain HTTP only to `localhost`, so API calls got 401.
- Card text with a made-up issuer: the extraction offers Jev only issuers it knows (domain/extraction/jev-extraction.ts), and registration is refused. Use 신한카드 or 삼성카드 with synthetic merchants.
- An outsider POST with an empty body to probe authorization: validation answers 400 before the ownership check. Send a valid body.

## Watch out
- Page loads and static files count against the anonymous 180/min per-address limit. Two browsers per case can trip it without the budget wait.
- The synthetic Jev answers chat only by matching period, kind and category words in the question.
