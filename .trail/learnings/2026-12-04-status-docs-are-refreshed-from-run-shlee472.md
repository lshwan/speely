---
title: Status docs are refreshed from run records that live outside the worktree
author: Shlee472
date: 2026-12-04
branch: lshwan/status-docs-refresh
cost: { minutes: 7, tokens: 147384 }
id: l-7df49647
scope: repo
status: active
src: agent
touches:
  - docs/status/beta-current-status.md
  - docs/status/beta-readiness.md
  - docs/status/implementation-progress.md
  - docs/status/mvp-plan.md
  - docs/status/store-readiness.md
  - docs/status/store-submission.md
  - scripts/review/format.ts
---

## Decided
The status docs (docs/status/) are newest-first logs. A refresh adds one dated entry or section at the top of each doc and corrects claims in place only where a doc keeps a "current state" table (beta-current-status "남은 필수 작업" and the dependency table, the store-readiness summary table). History entries are never rewritten. User product decisions go into mvp-plan as dated "YYYY-MM-DD 사용자 결정" lines in the section they belong to.

## Watch out
- The evidence for "verified" is not in a worker worktree. Device-suite pass records are in `$(git rev-parse --git-common-dir)/speely-suite-runs/<commit>/`. `reports/device-results.json`, `reports/acceptance-test-logs/` and `.cache/staging-infra/run.log` are in the main checkout only, because they are git-ignored. A worktree that looks for them locally finds nothing and may wrongly report "no evidence".
- `npm run format:check` does not check Markdown. Its ruff step fails in a fresh worktree because ruff is installed only in the main checkout's `.cache/format-tools`. That failure has nothing to do with a docs change.

In the code: docs/status/*.md; main checkout reports/ and .cache/staging-infra/; scripts/review/format.ts (ruff pin).
