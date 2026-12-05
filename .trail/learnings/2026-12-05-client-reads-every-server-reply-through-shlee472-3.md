---
title: "Client reads every server reply through a shared schema; drift is an uncertain 502, and replies never reject a newer server's fields"
author: Shlee472
date: 2026-12-05
branch: lshwan/c3-contracts
cost: { minutes: 4, tokens: 13465 }
id: l-71e59fce
scope: repo
status: active
replaces: l-030f9ff9
src: agent
touches:
  - app/api.ts
  - domain/contracts.ts
  - app/offline/design-drafts.ts
  - domain/design-equality.ts
  - tests/client/api-contracts.test.ts
  - tests/server/response-contracts.test.ts
---

## Decided
- The client calls the server only through apiGet(schema, path, signal) and apiSend(schema, path, { method, body, signal }); every reply is parsed by a zod schema from domain/.
- Request and reply schemas share one definition of each shape's fields; only the unknown-key policy differs. Requests are strict. Replies never reject extra keys: top-level reply objects drop them; dashboards, chat widgets and ledger rules keep them at every depth (z.looseObject), so one newer nested field cannot fail an older app's ledger load (dashboards load in the same Promise.all as transactions).
- A write whose reply the client reads nothing from is checked with acknowledgementSchema (any JSON object).
- A reply that fails its schema is ApiClientError 502 with a fixed Korean message and 오류 번호 from x-trace-id; for a request that may change data it carries the "저장 요청이 처리됐는지는 아직 확인할 수 없어요" notice, so outbox, password, sign-up and deletion flows keep treating it as uncertain. Never a 4xx: ImportDialog deletes a queued import on 400.

## Tried and ruled out
- Reply schemas embedding the strict request schemas: an extra nested field would leave the whole ledger unloaded on older apps.
- Stripping unknown keys inside documents: a later save would silently drop the newer field.

## Watch out
- Loading is tolerant, saving is not: an older app still cannot save or keep as a draft a dashboard holding a field it does not know, nor add such a chat widget, because the design-draft store, sameDesignContent and onWidget re-parse with the strict schemas (same as before the contracts). Loosening those is a stored-format decision.
- A new enum value (widget kind, theme) still fails an older app's reply parse; a versioning decision for whoever adds it.
- Components may not import zod: export array schemas from domain/ (ledgerRuleListSchema).

In the code: app/api.ts (sendChecked, contractMismatchError), domain/contracts.ts (widgetFields, dashboardFields, replyWidgetSchema, savedDashboardSchema, acknowledgementSchema), app/offline/design-drafts.ts, domain/design-equality.ts, tests/client/api-contracts.test.ts, tests/server/response-contracts.test.ts
