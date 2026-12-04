---
title: "Dead-code sweep keeps the linter's unnecessary-condition findings and deletes the unused trace-step helper"
author: Shlee472
date: 2026-12-04
branch: lshwan/dead-code-sweep
cost: { minutes: 7, tokens: 103227 }
id: l-fadd7c83
scope: repo
status: active
src: agent
touches:
  - app/App.tsx
  - app/import/useDialogFocusTrap.ts
  - app/import/useImportDraft.ts
  - app/import/useImportOutbox.ts
  - app/import/useManualDraft.ts
  - app/offline/encrypted-drafts.ts
  - db/database.ts
  - db/postgres-database.ts
  - domain/contracts.ts
  - domain/design-generation.ts
---

## Decided
- Dead code in app/server/domain/db was found two ways: a scan of every `export` name against all tracked ts/tsx/js/json/java/swift/html files outside its own module, and oxlint run with extra rules the repo config does not enable (no-unnecessary-type-assertion, no-unused-vars).
- `traceStep` was deleted, not wired up: nothing called it. Debug sub-step spans (the logging rule's "timings of sub-steps") should bring it back together with their first caller.
- Symbols used only in their own file lost `export` instead of being deleted.

## Tried and ruled out
- Fixing oxlint's typescript/no-unnecessary-condition findings (~50 in product code) in the same sweep: most guard values whose static type is narrower than what arrives at runtime (array indexing without noUncheckedIndexedAccess, native bridge payloads, stored JSON). Removing them could change behaviour, so each needs its own judgment.

## Watch out
- The repo's oxlint config does not enable no-unnecessary-type-assertion or no-unnecessary-condition, so `npm run lint` does not report them. Pass the rules explicitly with -D to find them.
- In-file-only exports can still be named in docs or rules (`SpanFields` in coding-style.md, `PostgresOptions` in an infra comment). Unexporting them is safe because nothing imports them.

In the code: `npx oxlint --type-aware -A all -D typescript/no-unnecessary-type-assertion -D eslint/no-unused-vars app server domain db`
