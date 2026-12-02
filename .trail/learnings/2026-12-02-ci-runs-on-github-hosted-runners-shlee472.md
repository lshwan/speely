---
title: CI runs on GitHub-hosted runners again; one repository variable moves it back to the Mac
author: Shlee472
date: 2026-12-02
branch: lshwan/ci-hosted-runners
cost: { minutes: 19, tokens: 196217 }
id: l-8c301dcb
scope: repo
status: active
src: agent
touches:
  - tests/tooling/ci-node-version.test.ts
  - ".github/workflows/check.yml"
  - docs/process/orca-worktree-lifecycle.md
  - scripts/operations/staging/print-destroy-targets.ts
  - tests/tooling/ios-acceptance.test.ts
  - ".github/actions/playwright-chromium/action.yml"
  - docs/process/environments.md
  - tests/db/migrate.test.ts
---

## Decided
- GitHub's Actions minutes reset (2026-12), so every Validate job runs on GitHub-hosted runners by default: Ubuntu 24.04, except `format` on macOS 15, because swift-format is pinned to Xcode 16.2. Hosted macOS bills 10x Linux on this private repo.
- Moving back to the self-hosted Mac takes no workflow edit: `gh variable set SPEELY_CI_RUNNER --body self-hosted` (delete the variable to return). `runs-on` picks the runner from `vars`.
- Mac-only steps (isolation action, host-Python assert, e2e port sweep) run on `runner.environment != 'github-hosted'`, hosted-only steps on `== 'github-hosted'`. A runner of unknown kind therefore always gets isolated.
- CI pins Node to the production image's version (one workflow env value, guarded by a test against the Dockerfile's FROM tags), not a floating `24`.
- On hosted runners, e2e uses 2 server slots (private-repo Linux runners have 2 vCPUs); the Mac keeps 4.

## Tried and ruled out
- Floating `node-version: 24`: hosted runners resolve to 24.23, which bundles SQLite 3.54.1. There, migration 3's `json_set(payload,'$.widgets',(SELECT json_group_array(...)))` stores the widgets as a JSON *string*, and tests/db/migrate.test.ts fails. Production (24.22, SQLite 3.53.4) and the Mac (24.15) are unaffected. This is a latent bug in an applied migration, left for its own unit; bumping Node in the Dockerfile requires fixing it first.
- Caching NDK 26.1 / CMake 3.22.1 on hosted runners: the image already holds other NDKs, and restoring about 1 GB from the cache costs about what sdkmanager's download does.

## Watch out
- Vitest had run only on macOS since 2026-10-19. Linux-only breaks found by running the suite in Docker: `ditto` (macOS-only; the attempt-evidence test now runs on darwin only), and `readFile('/dev/stdin')`, which fails with ENXIO when stdin is a socket (spawnSync `input`). Read `process.stdin` instead.
- Tests rely on `zip`, `unzip` and `jq` being on PATH. Hosted Ubuntu has them; a bare node Docker image does not.
- A Docker repro mounted at `/work` falsely fails the exploratory-harness "no repository words" test, because xlsx fixtures contain `xl/worksheets`. Mount elsewhere.
- .claude/scripts/worktree-status.py's "runner idle or offline" check queries only self-hosted runners. On hosted runners it misfires while jobs wait to be assigned (left to the orchestrator).

In the code: .github/workflows/check.yml (SPEELY_CI_RUNNER, SPEELY_NODE_VERSION), .github/actions/playwright-chromium, .github/actions/self-hosted-isolation, tests/tooling/ci-node-version.test.ts, docs/process/environments.md (CI bullet).
