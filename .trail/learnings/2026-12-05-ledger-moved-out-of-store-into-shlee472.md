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
- Normal ledger reads are strict: a stored row that fails its schema is a 500 (StoredRecordError), not a 400 field error.
- Departure cleanup (leaving a ledger, deleting an account) stays tolerant on purpose (orchestrator decision): it reads other members' transactions as a loose JSON record, clears the departed member from payerId/consumerId, and writes the payload back as dev did, with no schema check on the rest. A row that fails the transaction schema, or carries a remaining person id that is not an account id, does not block leaving or account deletion. A payload that is not a JSON object still blocks departure, as on dev; only the status changed: dev answered 400 '입력 형식을 확인하세요.' (its parse threw a ZodError), here StoredRecordError answers 500. A skipped row would keep the departed member's id.
- DELETE of a rule checks membership before parsing the rule id, so a non-member gets 404 for any rule id, unlike the other ledger routes.
- Pattern suggestion and pattern contribution SQL stays on Store because it reads the consents table; it moves with the consent split.

## Tried and ruled out
- Parsing departure rows with the strict transaction schema: one corrupt row made leaving or deleting an account fail with 500.
- Checking that the rewritten payerId/consumerId are null or a uuid: a remaining member's legacy non-uuid person id made departure fail with 500 where dev let it through.
- A TypeScript-compiler codemod for the ~180 caller sites: TypeScript 7 has no JS API. Driving the rewrite from `tsc` error positions worked.

## Watch out
- The account-deletion impact preview queries the transactions table directly; route it through the ledger repository when that feature next changes.
- Playwright e2e ports collide with other worktrees' runs; set SPEELY_E2E_PORT and SPEELY_E2E_API_PORT.

In the code: server/ledger/transactions.ts (departureRowSchema, replaceTransactionPayload), server/ledger/service.ts, server/stored-records.ts, server/groups/service.ts.
