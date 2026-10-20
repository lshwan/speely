---
title: "Layout pass on tests, scripts and root configs (second round)"
author: Shlee472
date: 2026-10-20
branch: lshwan/layout-tests-scripts
cost: { minutes: 11, tokens: 100332 }
touches:
  - playwright.compiled.config.ts
  - scripts/review/architecture-rules.ts
  - scripts/review/check-architecture.ts
  - scripts/review/lint-baseline.json
  - scripts/review/lint.ts
  - scripts/review/source-comments.ts
  - scripts/review/violation-baseline.ts
  - tests/domain/statement-chunks.test.ts
  - tests/domain/workbook-text.test.ts
  - tests/tooling/lint-plugins.test.ts
---

## Decided
- The Oct 19 layout pass had already covered almost all of tests/ and scripts/. A syntax-tree scan (statements or declarations sharing a line, block bodies starting on the `{` line, odd indentation outside literals, consecutive top-level declarations without a blank line) is a faster way to find what's left than reading files.
- Blank lines are added only between consecutive top-level declarations and between consecutive top-level it/test/describe calls. Entry-point statement runs, such as `const report=...` followed by an `if` that checks it, stay together as one logical step.
- Equivalence was checked per file: the esbuild transform with minifyWhitespace matches HEAD, and the text with all whitespace stripped matches too. The second check catches added braces or trailing commas that the emit comparison might normalise away.

## Tried and ruled out
- Wrapping a brace-less `for(...)if(...){}` body in braces, or adding a trailing comma when splitting an object: neither is whitespace-only. Break the line and indent instead, as tests/server/ai.test.ts does.
- In zsh, `$files` from a space-separated string is not word-split; use an array.

## Watch out
- Long lines in tests/e2e (amount-evidence, extraction-failure-context) and scripts/build/offline-shell-plugin.ts are template literals holding injected code. Leave them alone.
- JSDoc continuation lines (` * `) show up as odd indentation, which is a false positive.
- Lowering lint-baseline.json conflicts with any branch that also edits it. Regenerate it after rebasing; never hand-merge it.
- tests/e2e/, playwright.device.config.ts, tests/tooling/physical-device.test.ts and tests/server/jev-category.test.ts were deferred to the later layout-remaining pass.
