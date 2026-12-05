---
title: "Client reads every server reply through a shared schema; drift is an uncertain 502, and replies never reject a newer server's fields"
author: Shlee472
date: 2026-12-05
branch: lshwan/c3-contracts
cost: { minutes: 5, tokens: 30908 }
id: l-030f9ff9
scope: repo
status: active
replaces: l-2ca14253
src: agent
touches:
  - domain/contracts.ts
  - domain/jev-chat.ts
  - scripts/review/lint-baseline.json
  - tests/client/api-contracts.test.ts
  - tests/e2e/account-deletion.spec.ts
  - tests/client/stubbed-api.ts
  - app/api.ts
  - domain/account-contracts.ts
  - tests/server/response-contracts.test.ts
---

## Decided
- The client has no unchecked way to call the server: apiGet(schema, path, signal) and apiSend(schema, path, { method, body, signal }) parse every reply with a zod schema from domain/.
- Request and reply schemas share one definition of each shape's fields; only the unknown-key policy differs. Requests are strict. Replies never reject extra keys: top-level reply objects drop them, and documents the app saves back (dashboards, chat widgets, ledger rules) keep them at every depth (z.looseObject), so an older app neither fails to load nor strips a newer server's field when it saves.
- A write whose reply the client reads nothing from is checked with acknowledgementSchema (any JSON object). Checking fields the client never uses would turn a committed write into an error.
- A reply that fails its schema is ApiClientError 502 with a fixed Korean message and 오류 번호 from x-trace-id. For a request that may change data it carries the "저장 요청이 처리됐는지는 아직 확인할 수 없어요" notice, so the outbox, password, sign-up and deletion flows keep treating it as uncertain. Never a 4xx: ImportDialog deletes a queued import on 400.

## Tried and ruled out
- Reply schemas that embed the strict request schemas: one extra nested widget or rule field from a newer server would fail GET dashboards, which shares the ledger load's Promise.all, so the whole ledger would stay unloaded on older apps.
- Stripping unknown keys inside saved documents: the app saves the dashboard back, silently dropping the newer field.

## Watch out
- A new enum value (a widget kind, a theme) still fails an older app's reply parse; that is a versioning decision for whoever adds it.
- Components may not import zod (architecture rule): export array schemas from domain/ (ledgerRuleListSchema) instead of z.array in a component.
- Mocked client tests go through tests/client/stubbed-api.ts, which still applies the caller's schema.

In the code: app/api.ts (sendChecked, contractMismatchError), domain/contracts.ts (widgetFields, dashboardFields, replyWidgetSchema, savedDashboardSchema, acknowledgementSchema), domain/account-contracts.ts, tests/client/api-contracts.test.ts, tests/server/response-contracts.test.ts
