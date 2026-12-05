---
title: A helper a component needs cannot live in a hook file or an app module; read input into plain data in the hook instead
author: Shlee472
date: 2026-12-05
branch: lshwan/import-roles
cost: { minutes: 8, tokens: 123376 }
id: l-fe3df9e0
scope: repo
status: active
src: agent
touches:
  - scripts/review/architecture-rules.ts
  - tests/tooling/architecture-rules.test.ts
  - app/import/ImportDialog.tsx
  - app/import/ManualEntryForm.tsx
  - app/import/source-input.ts
  - app/import/useDialogActivity.ts
  - app/import/useManualEntry.ts
  - app/import/useSourceImport.ts
  - domain/failure-message.ts
---

## Decided
Components may import only components, hooks and domain, so a pure helper both a component and its hook need has no legal home in app/: a hook file now flags it (hook-exports) and a kebab-case module is refused by component-imports. The import sheet solved it by having the hook hand the component plain data (form fields read once as text) so the component needs no helper. Error text for import actions uses the shared failureMessage, not a local copy.

## Tried and ruled out
Moving the form-text helper into its own app module: component-imports refuses it. Putting it in domain: it is about DOM form entries, not ledger contracts.

## Watch out
hook-exports covers every app-layer importer, hooks included, and counts default and namespace imports as non-hook names. Swapping a local error helper for failureMessage changes what users see for ZodError, non-Errors and empty messages (Korean fallback instead of raw text or blank).

In the code: scripts/review/architecture-rules.ts (hookExports, importedNames), app/import/useManualEntry.ts (formValues), domain/failure-message.ts.
