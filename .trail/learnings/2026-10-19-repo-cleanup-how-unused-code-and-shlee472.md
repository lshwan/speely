---
title: "Repo cleanup: how unused code and duplicate tests were proven"
author: Shlee472
date: 2026-10-19
branch: lshwan/repo-cleanup
cost: { minutes: 8, tokens: 190031 }
touches:
  - app/account/deleted-account-storage.ts
  - app/account/device-erasure-keys.ts
  - app/native/native-account-links.ts
  - app/offline/design-save-queue.ts
  - app/offline/import-drafts.ts
  - app/offline/import-outbox.ts
  - app/offline/manual-drafts.ts
  - domain/contracts.ts
  - domain/duplicates.ts
  - domain/jev-category.ts
---

## Decided
- Unused exports were found by grepping each `export` declaration name across all tracked files except its own module (tests, scripts, experiments and other worktrees included); only names with zero outside hits were unexported.
- Unused locals/imports came from `npx oxlint --type-aware --format unix ...` filtered on no-unused-vars / no-unassigned-vars; the lint baseline was lowered with `npm run lint -- --update-baseline`.
- tests/e2e/manual-input-preservation.spec.ts is a strict subset of tests/e2e/import-session.spec.ts (same fill, tab switch, save and server-row assertions; import-session also closes and reopens).

## Tried and ruled out
- Deleting zero-reference device harnesses and experiment inputs (eval-android-capture/import-draft, verify-android-import-draft, diagnose-local, table-category/additional-cases.json, prompts/extraction-candidate-ko.txt): they reproduce report evidence cited in docs/status or are inputs for planned evals, so they were kept as candidates.
- Most similarly named test pairs (startup vs startup-reconnect, transaction create vs edit response loss, import session vs draft isolation, native-model lifecycle files) cover different branches, so they are not duplicates.

## Watch out
- domain/extraction/extraction.ts `redactIdentifiers` has no callers, but .claude/rules/coding-style.md names it as the redaction mechanism. Deleting it needs a rule update the user has to decide on.
- app/App.tsx has unused imports (ArrowDownToLine, transactionInputSchema), but another worker owns the App.tsx member list, so they were left alone.
- Before editing, check other worktrees with `git -C ../<worktree> status --short`. Parallel workers keep uncommitted edits there, which branch diffs do not show.
