---
title: Ledger moved out of Store into repository and service; pattern SQL stays on Store until the consent split
author: Shlee472
date: 2026-12-05
branch: lshwan/ledger-store-split
cost: { minutes: 17, tokens: 250767 }
id: l-7026ad34
scope: repo
status: active
src: agent
touches:
  - domain/ledger.ts
  - experiments/server-model/eval-jev-chat.ts
  - scripts/regression/eval-backup-deletion.ts
  - scripts/review/lint-baseline.json
  - server/ledger/routes.ts
  - server/ledger/rules.ts
  - server/ledger/service.ts
  - server/ledger/transactions.ts
  - server/model/ai.ts
  - server/store.ts
---

## Decided
- The ledger feature follows the server feature shape: repository modules hold SQL only and parse stored rows with zod; the service holds membership, revision and duplicate-review rules and the Store.atomic boundaries; routes parse, call the service, log.
- A stored row that fails its schema is a server fault (500, generic message), not a 400 field error: the repository throws StoredRecordError instead of letting a ZodError reach the request error handler.
- Pattern suggestion and pattern contribution SQL stays on Store because it reads the consents table; it moves with the consent split, not with the ledger.
- DELETE of a rule now parses both route params before the membership check, like every other ledger route (a non-member with a malformed rule id gets 400, was 404).

## Tried and ruled out
- A TypeScript-compiler codemod for the ~180 caller sites: the repo's TypeScript 7 has no JS API. Driving the rewrite from `tsc` error positions ("Property 'x' does not exist on type 'Store'") with a paren-balanced argument scanner worked.

## Watch out
- Storing a payload goes through `z.object(transactionInputSchema.shape)` (strips id/owner/revision/patternSuggestion); stored JSON key order now follows the schema shape.
- Service functions take typed input; callers that passed untyped literals (old `unknown[]`) need `TransactionInput` / `ClassificationRule` / `DuplicateResolution` annotations.
- Playwright e2e ports collide with other worktrees' runs; set SPEELY_E2E_PORT and SPEELY_E2E_API_PORT to free ports.

In the code: server/ledger/transactions.ts, server/ledger/rules.ts, server/ledger/service.ts, server/stored-records.ts, Store.patternSuggestion / Store.refreshContribution.
