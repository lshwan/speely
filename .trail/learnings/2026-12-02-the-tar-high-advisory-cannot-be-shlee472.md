---
title: "Clear the tar high advisory by forcing tar 8 under its two parents, accepting that node-llama-cpp source builds break until cmake-js supports it"
author: Shlee472
date: 2026-12-02
branch: lshwan/audit-tar
cost: { minutes: 3, tokens: 66425 }
id: l-9f36986e
scope: repo
status: active
src: agent
touches:
  - package.json
  - .github/workflows/check.yml
  - Dockerfile
---

## Decided
User decision: force tar 8 with npm `overrides` scoped to the two parents that pull it in (@capacitor/cli and cmake-js), and keep CI's `npm audit --audit-level=high` unchanged (no `--omit=dev`). No tar 7.x release fixes the Nov 2026 node-tar highs, and both parents (including their latest versions) still declare tar ^7. Remove the override once cmake-js declares tar 8 (and @capacitor/cli, or it can stay scoped to whichever still lags).
Accepted breakage: tar 8 is an API rewrite. `extract()` without `file` returns a Promise instead of a writable stream, so cmake-js 8.0.0's `downloadTgz` (`gunzip.pipe(tar.extract(options))`) throws `dest.on is not a function`. That breaks node-llama-cpp's build-from-source path, which getLlama() falls back to only when no prebuilt binary loads. @capacitor/cli's `extract({ file, cwd })` works on tar 8. The server image builds and boots with it.

## Tried and ruled out
Auditing shipped dependencies only (`npm audit --omit=dev`): it still fails on tar, because tar is not dev-only. `@cantoo/capacitor-llama` (in dependencies) depends on node-llama-cpp for its unused Electron target, which pulls in cmake-js and tar, and the server image's `npm ci --omit=dev` installs that chain. Choosing it would also have stopped CI from gating dev-tool advisories.
Upgrading the parents: @capacitor/cli 9.0.0 and cmake-js 8.0.0 (latest) still declare tar ^7; node-llama-cpp 3.22.4 still uses cmake-js ^8.

## Watch out
`npm ls tar` shows node-llama-cpp under the root (it is also a root devDependency), which hides the production path through @cantoo/capacitor-llama. Check the lockfile's `dev` flag on node_modules/tar instead. Scoped overrides install one nested tar per parent (node_modules/<parent>/node_modules/tar) and no root tar. `tsx` launches the server in the image but is a devDependency, so it was misfiled for any --omit=dev audit (reported, not moved).

In the code: package.json `overrides` (`@capacitor/cli` > tar, `cmake-js` > tar); .github/workflows/check.yml `npm audit --audit-level=high`; Dockerfile runtime stage `npm ci --omit=dev`.
