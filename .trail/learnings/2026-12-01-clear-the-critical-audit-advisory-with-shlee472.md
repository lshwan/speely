---
title: Clear the critical audit advisory with the lockfile and leave the glob and minimatch moderates for their own change
author: Shlee472
date: 2026-12-01
branch: lshwan/audit-cross-spawn
cost: { minutes: 5, tokens: 61612 }
id: l-deb251f2
scope: repo
status: active
src: agent
touches:
  - package-lock.json
  - scripts/regression/full-regression.ts
---

## Decided
The cross-spawn critical advisory (and fast-uri moderates) were cleared with plain `npm audit fix`: lockfile-only patch bumps inside the parents' ranges. The glob/minimatch moderates were left open because their only fix is glob 14 (a major), reachable only by bumping @fastify/static, which serves the production web build, and rimraf under @capacitor/cli. CI audits at --audit-level=high, so moderates do not fail it.

## Tried and ruled out
Trusting `npm audit`'s "fix available via npm audit fix" for glob/minimatch: running it leaves them in place, because the fix needs a parent upgrade to move glob across a major, which audit fix won't do on its own.

## Watch out
A lockfile change invalidates full-regression and web-build evidence, because both hash package-lock.json; the next real run regenerates them. In a fresh worktree `npm run format:check` exits 1 because the pinned ruff isn't installed, even when Prettier is clean.

In the code: package-lock.json; scripts/regression/full-regression.ts fingerprint(); advisories GHSA-qxr8-q827-836c (glob, fixed 14.0.6), GHSA-g3hv-75wg-m249 (minimatch, fixed 11.0.1); @fastify/static >= 10.1.9 depends on glob ^14; rimraf 6.1.4 on glob ^14.
