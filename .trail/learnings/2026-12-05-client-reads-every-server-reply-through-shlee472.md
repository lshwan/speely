---
title: "Client reads every server reply through a shared schema; drift is an uncertain 502, and reply schemas never reject extra fields"
author: Shlee472
date: 2026-12-05
branch: lshwan/c3-contracts
cost: { minutes: 14, tokens: 291566 }
id: l-2ca14253
scope: repo
status: active
src: agent
touches:
  - app/App.tsx
  - app/account/AccountDeletionPanel.tsx
  - app/account/EmailVerificationPanel.tsx
  - app/account/PasswordPanel.tsx
  - app/account/RecoveryPanel.tsx
  - app/account/useCredentialAuth.ts
  - app/account/useDeletionRecovery.ts
  - app/account/useDeviceErasure.ts
  - app/api.ts
  - app/import/ImportDialog.tsx
---

## Decided
- The client has no unchecked way to call the server: apiGet(schema, path, signal) and apiSend(schema, path, { method, body, signal }) parse every reply with a zod schema from domain/.
- Reply schemas are plain z.object (unknown keys stripped), never .strict(): a server deploy that adds a field must not break installed apps, which update slowly.
- A write whose reply the client reads nothing from is checked with acknowledgementSchema (any JSON object). Checking fields the client never uses would turn a committed write into an error.
- A reply that fails its schema is ApiClientError 502 with a fixed Korean message and 오류 번호 from x-trace-id. For a request that may change data it carries the "저장 요청이 처리됐는지는 아직 확인할 수 없어요" notice, so the outbox, password, sign-up and deletion flows keep treating it as uncertain. Never a 4xx: ImportDialog deletes a queued import on 400.

## Tried and ruled out
- Strict reply schemas: an earlier strict suggest-response schema already broke older bundled clients when the server added a field.

## Watch out
- Components may not import zod (architecture rule): export array schemas from domain/ (ledgerRuleListSchema) instead of z.array in a component.
- Mocked client tests go through tests/client/stubbed-api.ts, which still applies the caller's schema, so a mock returning a wrong shape fails the way production would (as a ZodError there, ApiClientError in production).

In the code: app/api.ts (sendChecked, contractMismatchError), domain/contracts.ts (acknowledgementSchema, transactionSchema, savedDashboardSchema), domain/account-contracts.ts, tests/client/api-contracts.test.ts, tests/server/response-contracts.test.ts
