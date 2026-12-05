---
title: "The iOS suite's auth-field experiment finds the sign-in form by its file path"
author: Shlee472
date: 2026-12-05
branch: lshwan/auth-fields-home
cost: { minutes: 5, tokens: 69779 }
id: l-1a06d26e
scope: repo
status: active
src: agent
touches:
  - scripts/build/suite-auth-fields-plugin.ts
  - tests/tooling/suite-auth-fields.test.ts
  - app/account/Auth.tsx
---

## Decided
The stall-experiment Vite plugin rewrites the sign-in form's inputs by locating the one module that holds them by path, so that path is defined once in the plugin and exported; the tooling test reads the real form and builds its fixture from the same constant.

## Watch out
Moving the sign-in form to another file (as the App component split did) breaks this without touching iOS code: the tooling test fails with "<path> has 0 copies of autoComplete=...", and a bare or bare-text-password suite build would refuse to build. Move the constant with the form. The XCUITests find fields by label, so they don't care.

In the code: scripts/build/suite-auth-fields-plugin.ts `authFormModule` (now 'app/account/Auth.tsx'); tests/tooling/suite-auth-fields.test.ts.
