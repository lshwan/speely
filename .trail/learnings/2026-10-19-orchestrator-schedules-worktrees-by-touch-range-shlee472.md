---
title: Orchestrator schedules worktrees by touch range
author: Shlee472
date: 2026-10-19
branch: lshwan/orchestration-rules
cost: { minutes: 1, tokens: 45789 }
touches:
  - AGENTS.md
---

## Decided
AGENTS.md (Head orchestrator, step 2 Schedule) makes worktree sequencing the orchestrator's call: estimate each unit's touched files, including shared bookkeeping (scripts/review/*-baseline.json, package.json, tests/e2e, .github/workflows), compare with open worktrees/PRs, parallelise disjoint units, hold or stack overlapping ones, broad passes last. After each merge, workers rebase onto origin/dev and regenerate baselines with --update-baseline rather than hand-merging.

## Tried and ruled out
Nothing; the rule content was specified by the user.

## Watch out
`trail check` on AGENTS.md edits reports keyword-match conflicts against unrelated code learnings (test helpers, useSession hook, "pass code"). Justify them in the commit message instead of rewording the docs.
Worktrees carry the trail installer's local reorder of the SessionStart/UserPromptSubmit hook blocks in .claude/settings.json; never stage that reorder.
