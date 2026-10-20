---
title: "Server/db/security layout pass: what was already compliant"
author: Shlee472
date: 2026-10-20
branch: lshwan/layout-server
cost: { minutes: 6, tokens: 119167 }
touches:
  - security/semgrep-fixtures.tsx
  - server/account/password-reset-grants.ts
  - server/store.ts
---

## Decided
- server/ (minus server/model/), db/ and security/ were already almost entirely in the one-statement-per-line layout after the earlier pass; only server/store.ts (two unbraced nested `for…for…if` bodies one indent short), server/account/password-reset-grants.ts issue() (no blank lines between steps) and security/semgrep-fixtures.tsx (no blank line between fixture pairs) needed changes.
- Comma-continued declarator lists (`const a=…,\n    b=…;`) were kept: they already put one declarator per line, and splitting them adds `const` tokens, so esbuild's minifyWhitespace emit differs (only minifySyntax folds them back).
- Equivalence proof per file: esbuild transform with minifyWhitespace identical, whitespace-stripped source identical, comment lines identical.

## Tried and ruled out
- Treating long single-line lines (expression-bodied route arrows, SQL strings) as violations: the Layout rule is about statements and block bodies, not line length.

## Watch out
- semgrep-fixtures.tsx is run with `semgrep --test`; each `// ruleid:` / `// ok:` comment must stay directly above its line. Blank lines between pairs are safe, a blank line between comment and code is not.
- Check unbraced nested loop/if bodies for indentation; a statement-per-line scan alone misses them.
