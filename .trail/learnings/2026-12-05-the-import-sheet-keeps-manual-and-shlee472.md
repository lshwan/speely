---
title: "The import sheet keeps manual and source entry state in the shell, and the manual form reads its defaults only when it mounts"
author: Shlee472
date: 2026-12-05
branch: lshwan/d4-import-dialog
cost: { minutes: 14, tokens: 232303 }
id: l-f9b4fa15
scope: repo
status: active
src: agent
touches:
  - app/import/ImportDialog.tsx
  - app/import/ManualEntryForm.tsx
  - app/import/SourceImport.tsx
  - app/import/source-input.ts
  - app/import/source-keys.ts
  - app/import/transaction-save.ts
  - app/import/useDialogActivity.ts
  - app/import/useImportDraft.ts
  - app/import/useManualDraft.ts
  - app/import/useManualEntry.ts
---

## Decided
The import sheet is a thin shell over two entries, manual (직접 기록) and source (paste, file, table, capture). Each entry's state lives in a hook the shell calls, not in the child component, because switching tabs unmounts the child and the typed form, the read rows and the held manual date must survive the switch. The save itself (outbox, duplicate review, held completion) stays in the shell. The entries get the save function per call, so the hooks never depend on the shell. The source text is one union (capture, paste or file), and only a file has parts and only paste or file can open the table review.
## Tried and ruled out
- Keeping both entries mounted and hiding the inactive one: Playwright's strict locators count hidden elements, and both entries have fields with the same labels (금액 and others).
- Reading the manual form's saved values from a ref during render, as the old component did. The React lint flags it as soon as the code is in a hook. The old component was only spared because a call to a function declared later in it stopped the lint from analysing the component. The form is now keyed by its form version and reads the values once, in a useState initializer, when it mounts.
- A useReducer for the source transitions. Building the file input reads parts[0], which must throw inside the file-read try block so the error shows in the sheet. A reducer would throw during render instead.
## Watch out
Anything that must refill the manual form (restoring a draft, the next entry) has to bump the form version. Changing the values without a remount shows nothing.
In the code: app/import/ImportDialog.tsx (DialogView), useManualEntry.ts, useSourceImport.ts, source-input.ts, ManualEntryForm.tsx; tests/client/source-input.test.ts.
