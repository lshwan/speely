---
title: "Android Back closes the app's open layers innermost first and only backgrounds the app at the top level"
author: Shlee472
date: 2026-12-11
branch: lshwan/android-back
cost: { minutes: 1, tokens: 2769 }
id: l-4c4e23b8
scope: repo
status: active
src: agent
touches:
  - domain/import-review.ts
  - app/main.tsx
  - app/import/ImportDialog.tsx
  - capacitor.config.json
---

## Decided
Capacitor's App plugin hands Android Back to the app. The `disableBackButtonHandler` flag is removed because, while it was set, Back finished the Activity and silently lost import drafts. One Back stack lives at the app root. Every open layer registers how to close itself while it is open: the people popover, the issuer panel, a settings sub-screen (through its own close, which also consumes its history entry) and the import sheet. Back runs the layer registered last. With nothing open, the app calls minimizeApp, so the Activity stays alive in the background. On the import sheet, Back does exactly what Escape does: it answers the keep prompt with 계속 확인, asks before closing over unkept read rows, otherwise closes the sheet (kept mounted) as the X does, and does nothing while a save is busy.
This supersedes the settings learning's claim that Back walks WebView history because no backButton listener is registered.

## Tried and ruled out
A single flat stack ordered by registration time. React runs child effects before parent effects, so a panel inside the sheet that registers in the same commit as the sheet lands below it. The sheet owns a child stack instead: its handler closes its children first, then itself. While hidden it provides no stack, so a kept, hidden sheet never holds Back.
Keeping the sheet's pure Back decision in an app/import module. A component may not import app modules (architecture component-imports), so the decision lives in domain/import-review.ts.

## Watch out
A new overlay, sheet or sub-screen must call useBackHandler (or useBackLayer if it hosts inner layers), or Back skips past it. Only Android listens; iOS and the web keep their own behaviour. Vitest has no React rendering setup, so the wiring inside components is proven only by a phone run.

In the code: app/native/back-button.ts (createBackStack, closeInnerLayersFirst, watchAndroidBackButton), app/native/useBackHandler.ts, app/native/BackButtonRoot.tsx, app/main.tsx, app/import/ImportDialog.tsx stepBack, domain/import-review.ts sheetBackStep, capacitor.config.json, tests/client/back-button.test.ts.
