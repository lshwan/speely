---
title: "Ledger row's time and card line truncates on its own class, and layout tests count line boxes with a Range"
author: Shlee472
date: 2026-12-11
branch: lshwan/layout-nits
cost: { minutes: 11, tokens: 113009 }
id: l-2d2dd90d
scope: repo
status: active
src: agent
touches:
  - app/ledger/TransactionRow.tsx
  - app/styles/import.css
  - app/styles/ledger.css
  - tests/e2e/import-review-layout.spec.ts
  - tests/e2e/transaction-list.spec.ts
---

## Decided
The ledger row's time · card line stays on one line with an ellipsis, like the import draft summary. The truncation sits on its own class, never on every <small> in the row: the review view's pattern-suggestion sentence is also a <small> there, and truncating it hides its warning that the merchant and items were not checked. Draft notes in the paste review are block-level, so sibling notes never glue together (JSX drops the whitespace between them).

## Tried and ruled out
- Counting lines as height / computed line-height: line-height is `normal`, so it parses to NaN.
- Reproducing the phone wrap with the blind session's 'KB국민카드' at 390px in Playwright: it did not wrap there (the S24 is ~384px, with other fonts). The test uses a longer card name so it wraps without the fix.

## Watch out
Count an element's lines in Playwright with a Range: selectNodeContents, then the distinct rounded `top`s of getClientRects(). Port 8888 may be taken by another worktree's run; set SPEELY_E2E_PORT / SPEELY_E2E_API_PORT to free bases.

In the code: app/ledger/TransactionRow.tsx (.transaction-meta), app/styles/ledger.css, app/styles/import.css (.draft small), tests/e2e/transaction-list.spec.ts, tests/e2e/import-review-layout.spec.ts.
