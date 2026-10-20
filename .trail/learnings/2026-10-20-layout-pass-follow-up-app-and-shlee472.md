---
title: "Layout pass follow-up: app/ and domain/ long expressions"
author: Shlee472
date: 2026-10-20
branch: lshwan/layout-app-domain
cost: { minutes: 11, tokens: 143575 }
touches:
  - app/App.tsx
  - app/account/EmailVerificationPanel.tsx
  - app/api.ts
  - app/offline/design-save-queue.ts
  - app/offline/encrypted-drafts.ts
  - app/offline/import-outbox.ts
  - tests/server/backup.test.ts
---

## Decided
- app/ and domain/ were already mostly compliant after the Oct 19 pass; the follow-up only broke very long single expressions (nested ternaries with leading `?`/`:` continuation lines, long argument lists one per line) and added one missing blank line between top-level consts.
- Long string literals, JSX text runs and JSX attribute lists stay inline, matching the earlier pass.
- Equivalence proof per file: esbuild transformSync (minifyWhitespace, jsx automatic) of base vs working tree must be byte-identical, and source with all whitespace stripped must be identical. esbuild with jsx automatic does catch a dropped JSX space (checked with a negative test).

## Tried and ruled out
- `git diff -w` as the whitespace-only check: it does not ignore newlines inserted mid-line, so every line split reads as a non-whitespace change. Compare whitespace-stripped text instead.
- Splitting `const a=x,\n  b=y;` into separate consts: those already put one declaration per line, and splitting would change the AST.

## Watch out
- tests/server/backup.test.ts and backup-retention.test.ts time out (15s) under full-suite load, a different test each run, and pass alone. That's unrelated to app/domain changes.
