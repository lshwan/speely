---
title: Whole repo under the formatters; formatted-paths list removed
author: Shlee472
date: 2026-10-21
branch: lshwan/format-remaining
cost: { minutes: 4, tokens: 20794 }
touches:
  - scripts/review/format.ts
  - scripts/review/format-targets.ts
  - scripts/review/architecture-rules.ts
---

## Decided
- Supersedes the formatted-paths part of the Oct 20 "Formatters adopted" learning: every TS/JS, Python and Swift file is formatted, and `npm run format` / `format:check` take `git ls-files --cached --others --exclude-standard` filtered by extension, minus `.trail/` (installer-written) and files deleted from the working tree. scripts/review/formatted-paths.json no longer exists; do not recreate it.
- One statement per line comes from the formatters; one declaration per line comes from the `layout` lint rule, because Prettier keeps `let a, b` joined.

## Tried and ruled out
- A single Prettier pass: Prettier 3.9 is not idempotent on member chains whose last call takes an object literal (`reply.code(400).send({...})`, `page.locator(...).setInputFiles({...})`). Run it to a fixed point (`--list-different` until empty).

## Watch out
- Prettier writes `db.exec(\n  'SQL',\n)` and `store.db\n  .prepare(`. The SQL architecture rules had to allow whitespace around `.` and forbid whitespace in the non-literal lookahead; any new regex rule over source must expect formatter line breaks.
- Prettier joins `let a,\n  b;` onto one line, which the one-declaration-per-line lint rule then flags: split such declarations into separate `let`s before formatting.
- Equivalence proof for TS format commits: esbuild transform with minifyWhitespace and jsx 'transform', comparing HEAD vs working tree, merging adjacent string literals for the JSX `{' '}` splits (only app/App.tsx and app/import/TableImportReview.tsx needed it).
