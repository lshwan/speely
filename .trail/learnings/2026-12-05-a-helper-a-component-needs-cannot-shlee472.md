---
title: A helper a component needs cannot live in a hook file or an app module; read input into plain data in the hook instead
author: Shlee472
date: 2026-12-05
branch: lshwan/import-roles
cost: { minutes: 1, tokens: 3151 }
id: l-fe3df9e0
scope: repo
status: active
src: agent
touches:
  - app/import/useManualEntry.ts
  - domain/failure-message.ts
  - scripts/review/architecture-rules.ts
---

## Decided
Components may import only components, hooks and domain, so a pure helper both a component and its hook need has no legal home in app/: a kebab-case module is refused by component-imports, and parking it in a hook file breaks the file-role rule (hook files export hooks) even though the checker does not catch it yet. The import sheet solved it by having the hook hand the component plain data (form fields read once as text), so the component needs no helper. Error text for import actions uses the shared failureMessage, not a local copy.

## Tried and ruled out
Moving the form-text helper into its own app module: component-imports refuses it. Putting it in domain: it is about DOM form entries, not ledger contracts. Landing a check that flags non-hook imports from hook files in the same PR: an architecture rule must land with its coding-style.md row and prose, which needs the user's go, so it was held back as a proposal.

## Watch out
Swapping a local error helper for failureMessage changes what users see for ZodError, non-Errors and empty messages (Korean fallback instead of raw text or blank). A future hook-exports check should judge a default import by its local binding name, not as `default`, or a default-exported hook gets flagged.

In the code: app/import/useManualEntry.ts (formValues), domain/failure-message.ts, scripts/review/architecture-rules.ts (componentImports).
