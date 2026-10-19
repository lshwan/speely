---
title: Playwright device suite under the repo lint rules
author: Shlee472
date: 2026-10-19
branch: lshwan/device-chunking
cost: { minutes: 16, tokens: 153466 }
touches:
  - app/import/ImportDialog.tsx
  - app/import/read-statement-file.ts
  - app/import/workbook.worker.ts
  - domain/extraction/workbook-text.ts
  - package.json
  - scripts/review/lint-baseline.json
  - tests/domain/workbook-text.test.ts
  - tests/e2e/csv-import.spec.ts
  - app/import/StatementPartPicker.tsx
  - domain/extraction/statement-chunks.ts
---

## Decided
- Device specs (tests/device) keep per-worker phone state in a worker-scoped fixture (tests/device/helpers/phone-session.ts) instead of module-level `let`s, which module-state(no-module-let) forbids.
- Specs and fixtures destructure a real fixture (`{phone}`, `{playwright}`) instead of `{}`: Playwright requires an object pattern as the first argument and eslint(no-empty-pattern) rejects `{}`. Use `playwright._android` rather than importing `_android`.
- The fixture callback is not named `use`: react-hooks(rules-of-hooks) flags `use(...)` inside try/finally even in test code.
- Statement chunking lives in domain/extraction/statement-chunks.ts and owns `importTextLimit`; the part picker is app/import/StatementPartPicker.tsx with ids from crypto.randomUUID (no index keys).

## Watch out
- Run `npm run lint -- --update-baseline` only after every new file is clean; otherwise it records new violations instead of only lowering old ones.
- The live beta ledger is .cache/physical-beta.sqlite (what scripts/device/android use), not .data/local-beta.sqlite.
