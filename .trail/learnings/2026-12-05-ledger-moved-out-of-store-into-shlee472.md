---
title: Ledger moved out of Store into repository and service; pattern SQL stays on Store until the consent split
author: Shlee472
date: 2026-12-05
branch: lshwan/ledger-store-split
cost: { minutes: 39, tokens: 123793 }
id: l-7026ad34
scope: repo
status: active
src: agent
touches:
  - server/groups/service.ts
  - server/ledger/routes.ts
  - server/ledger/service.ts
  - server/ledger/transactions.ts
  - server/stored-records.ts
  - tests/server/api.test.ts
  - domain/ledger.ts
  - experiments/server-model/eval-jev-chat.ts
  - scripts/regression/eval-backup-deletion.ts
---

## Decided
- The ledger feature follows the server feature shape: repository modules hold SQL only and parse stored rows with zod; the service holds membership, revision and duplicate-review rules and the Store.atomic boundaries; routes parse, call the service, log.
- A stored row that fails its schema is a server fault (500, generic message), not a 400 field error: the repository throws a StoredRecordError instead of letting a ZodError reach the request error handler.
- The departed-member cleanup reads other members' transactions through the same schema, so a corrupt stored payload makes leaving a ledger or deleting an account fail and roll back, instead of being rewritten.
- DELETE of a rule checks membership before parsing the rule id, so a non-member gets 404 for any rule id (unlike the other ledger routes, which parse every param first). Kept to preserve existing behaviour.
- Pattern suggestion and pattern contribution SQL stays on Store because it reads the consents table; it moves with the consent split.
- Normal ledger reads are strict: a stored row that fails its schema is a 500 (StoredRecordError), not a 400 field error.
- Departure cleanup (leaving a ledger, deleting an account) stays tolerant on purpose (orchestrator decision): it reads other members' transactions with a loose record schema and writes the payload back unchanged apart from payerId/consumerId, which must be null or an account id. Account deletion is a user right and must never be blocked by another member's row; skipping a bad row would instead keep the departed member's id in it.
- DELETE of a rule checks membership before parsing the rule id, so a non-member gets 404 for any rule id, unlike the other ledger routes.

## Tried and ruled out
- A TypeScript-compiler codemod for the ~180 caller sites: the repo's TypeScript 7 has no JS API. Driving the rewrite from `tsc` error positions with a paren-balanced argument scanner worked.
- Parsing departure rows with the strict transaction schema: one corrupt row made leaving or deleting an account fail with 500.
- A TypeScript-compiler codemod for the ~180 caller sites: TypeScript 7 has no JS API. Driving the rewrite from `tsc` error positions worked.

## Watch out
- The account-deletion impact preview still parses payloads as a loose record, so for a schema-invalid row the preview succeeds and the deletion then fails with 500. Counting through the ledger repository would make them agree.
- Stored payloads are written through `z.object(transactionInputSchema.shape)`; stored JSON key order follows the schema.
- Playwright e2e ports collide with other worktrees' runs; set SPEELY_E2E_PORT and SPEELY_E2E_API_PORT to free ports.

In the code: server/ledger/transactions.ts, server/ledger/rules.ts, server/ledger/service.ts, server/stored-records.ts, server/groups/service.ts, server/account/account-deletion-impact.ts.
- The account-deletion impact preview queries the transactions table directly; route it through the ledger repository when that feature next changes.
- Playwright e2e ports collide with other worktrees' runs; set SPEELY_E2E_PORT and SPEELY_E2E_API_PORT.

In the code: server/ledger/transactions.ts (departureRowSchema, clearedPeopleSchema), server/ledger/service.ts, server/stored-records.ts, server/groups/service.ts.
