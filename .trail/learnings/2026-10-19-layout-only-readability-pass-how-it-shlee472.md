---
title: "Layout-only readability pass: how it was done safely"
author: Shlee472
date: 2026-10-19
branch: lshwan/readability-layout
cost: { minutes: 13, tokens: 193794 }
touches:
  - app/App.tsx
  - app/abort-scope.ts
  - app/account/AccountDeletionPanel.tsx
  - app/account/AccountErasureGate.tsx
  - app/account/DeletionRecoveryNotice.tsx
  - app/account/EmailVerificationPanel.tsx
  - app/account/PasswordPanel.tsx
  - app/account/RecoveryPanel.tsx
  - app/account/deleted-account-storage.ts
  - app/account/deletion-attempts.ts
---

## Decided
- The repo-wide layout pass (Oct 2026) was produced by a throwaway AST-guided line-breaker kept in the session scratchpad, not a formatter in the repo. It only inserts line breaks/blank lines and re-indents two spaces per level; in-line compact spacing (`a=b`) is kept.
- Each change was proven equivalent before commit: whitespace-only text diff, identical TS AST (types included, JSX text compared under JSX whitespace rules), identical JSX emit, identical comments modulo leading whitespace.
- One commit per folder/feature, each reviewed separately.

## Tried and ruled out
- The repo's `typescript` is 7.x (native) and exposes no JS compiler API; AST tooling needs a TS 5.x copy outside the repo (the npx cache had one).
- Prettier: it would rewrite in-line spacing and quotes everywhere and the user ruled out adding a formatter.

## Watch out
- JSX: never break a line next to JSX text that starts/ends with a space, or next to whitespace-only text without a newline; that drops a visible space.
- Never touch lines inside template literals or multi-line strings (patch text, embedded Python/SQL, fixtures).
- `trail check` with the default base checks against origin and flags keyword matches on moved lines; for a layout-only commit those are false positives — use `--base HEAD~1` and say so in the commit message.
- Files with uncommitted work in the main checkout (ImportDialog.tsx, read-statement-file.ts, workbook.worker.ts, workbook-text.ts and its test, tests/device/, physical-device.ts) were skipped and still use the old dense layout.
