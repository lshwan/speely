---
title: The ledger hook owns the diary design and writes its scope in a layout effect
author: Shlee472
date: 2026-12-05
branch: lshwan/ledger-hook
cost: { minutes: 11, tokens: 211542 }
id: l-3df480bf
scope: repo
status: active
src: agent
touches:
  - app/design/useDiaryDesign.ts
  - app/App.tsx
  - app/account/usePatternConsent.ts
  - app/ledger/useLedger.ts
  - app/native/useCaptureAcknowledgement.ts
  - domain/unsaved-rows.ts
  - scripts/review/architecture-baseline.json
  - scripts/review/lint-baseline.json
  - tests/domain/unsaved-rows.test.ts
---

## Decided
- The ledger on screen (rows, members, categories, first load, reload, live poll, load failure, transaction saves) lives in one hook that also creates the diary design hook. They share the scope ref and the refresh-version counter: a refresh adopts the saved design, and a design save makes older refreshes stale. Created side by side in App, each needed the other first.
- The scope ref ("owner:ledger", read by late async results) is written in a layout effect with no dependency list. Render-time reads use the key computed during render. Every reader of the ref is an async action or an effect, and those run after layout effects.
- The per-scope load effect and App's scroll-to-top/import-dialog discard run through useEffectEvent, keyed on [groupId, ownerId], as the session hook already does.

## Tried and ruled out
- Writing the scope ref during render inside the hook: the react(refs) lint flags it in a new file (App had no baseline entry for it), and baselines only shrink.
- A dependency array on the scope layout effect: clear() on sign-out sets the ref to '' and relies on the next commit to rewrite it even if the key did not change.

## Watch out
- Calling the load through useEffectEvent still counts one react(set-state-in-effect); it was hand-carried from App to the new hook's baseline entry.

In the code: app/ledger/useLedger.ts, app/design/useDiaryDesign.ts (scope, supersedeRefreshes), app/App.tsx (leaveLedgerView), domain/unsaved-rows.ts applySavedTransaction, scripts/review/lint-baseline.json.
