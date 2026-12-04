---
title: "A ledger query's period is a union, and stored relative periods may still hold dates"
author: Shlee472
date: 2026-12-04
branch: lshwan/domain-types
cost: { minutes: 14, tokens: 182199 }
id: l-a7d1fdb4
scope: repo
status: active
src: agent
touches:
  - app/App.tsx
  - domain/contracts.ts
  - domain/design-plan.ts
  - domain/extraction/extraction.ts
  - domain/jev-chat.ts
  - domain/ledger.ts
  - domain/plan-query.ts
  - scripts/review/lint-baseline.json
  - server/model/ai.ts
  - tests/domain/domain.test.ts
---

## Decided
LedgerQuery is a discriminated union on `period`: custom carries required from/to, relative periods carry none. Stored dashboards written before this can hold from/to on a relative period (the editor kept them when switching away from custom), so the relative variant accepts the dates and drops them instead of refusing, or old documents would stop parsing.
The plan-to-query rule (aliases to ids) lives once in domain/plan-query.ts and returns a resolved/refused union; each caller maps a refusal to its own error (DesignPlanError, ApiError 422).

## Tried and ruled out
`dateSchema.optional().transform(() => undefined)` for the dropped dates: in zod 4 the transform makes the output key required (`from: undefined`), so every relative query literal in the code needed from/to. `dateSchema.transform(() => undefined).optional()` keeps the output key optional.

## Watch out
A parsed relative query can still have a `from: undefined` key; compare through JSON or toEqual, not toStrictEqual. Closures in JSX lose discriminant narrowing on `active.query`; pass the narrowed query into a child component instead of reaching for `!`.

In the code: domain/contracts.ts (querySchema, ignoredDateSchema), domain/plan-query.ts, domain/ledger.ts (bounds, withPeriod), app/App.tsx CustomRangeInputs.
