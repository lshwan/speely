---
title: "Staging acceptance case records: traces, ids, flow gaps"
author: Shlee472
date: 2026-10-24
branch: lshwan/acceptance-trace-records
cost: { minutes: 5, tokens: 46042 }
touches:
  - infra/scripts/staging/steps.sh
  - scripts/device/run-log-records.ts
  - tests/acceptance/README.md
  - tests/acceptance/helpers/acceptance-test.ts
  - tests/acceptance/helpers/account-api.ts
  - tests/acceptance/helpers/phone-acceptance-test.ts
  - tests/acceptance/helpers/synthetic-accounts.ts
  - tests/acceptance/phone/app.spec.ts
  - tests/acceptance/phone/capture.spec.ts
  - tests/acceptance/phone/on-device-design.spec.ts
---

## Decided
- Acceptance cases record `web-trace-ids` (x-trace-id of every browser and API response from the target), `created-ids` (account ids the clean-up sign-in and the API sessions learn) and `phone-model` as Playwright annotations; the reports in reports/ are the only store. API calls go through `tracedApi` (tests/acceptance/helpers/case-traces.ts) because APIRequestContext emits no response events.
- scripts/operations/staging/acceptance-test-logs.ts (staging `logs` step) selects each case's staging records by its traces, the account ids those traces and its clean-up name (inside its window), and staging LB requests whose user agent names the test phone (inside its window); every record sharing a trace follows. Production is read only for LB requests naming the phone: counted, never copied.
- A flow gap: state-changing 2xx /api request without a business checkpoint (except read-only POSTs), 4xx without a refusal checkpoint, 5xx without server.error/request.refused, a request only one side logged (except /api/health and the categorization routes the LB does not log), an observed trace with no records, no records at all. Any gap fails the step.
## Tried and ruled out
- Phone-UA seeding in production (other users' traffic); it is used on staging only, which has no other phones.
## Watch out
- Responses carrying `age` came from the CDN cache and replay another request's x-trace-id; they are skipped.
- The upgrade rehearsal's previous-release seed runs in another tree and writes its reports there; only this checkout's reports/ are read.
- Phone models can hold spaces (`Pixel 8`): read the annotation whole.
