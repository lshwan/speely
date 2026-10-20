---
title: Clearing an npm audit finding with the smallest bump
author: Shlee472
date: 2026-10-20
branch: lshwan/vite-audit
cost: { minutes: 3, tokens: 50098 }
touches:
  - package-lock.json
  - package.json
  - vite.config.ts
---

## Decided
- vite 8.2.2 -> 8.2.4 clears GHSA-698v-4r3x-3vcv / GHSA-r825-w8mm-5pxw / GHSA-587h-7wmj-h5pm (vite >=8.2.0 <=8.2.3, via its bundled launch-editor). 8.2.3 was never published. launch-editor is bundled inside vite, so `npm ls launch-editor` shows nothing and no other package moves.
- To get the smallest fix while keeping the caret-range style: `npm install -D --save-exact vite@<patch>`, then edit package.json back to `^<patch>` and run `npm install`. The lockfile stays on the patch version.

## Tried and ruled out
- `npm install -D vite@^8.2.4` resolves to the newest matching version (8.3.4), a minor bump that also rewrites most of the lockfile. Don't use it when the brief asks for the smallest version.

## Watch out
- The dev server's VITE_CONFIG_NATIVE_IGNORE_WARNING notice (extensionless import in vite.config.ts) and the build's INEFFECTIVE_DYNAMIC_IMPORT warnings were already there before this bump. They are not regressions.
