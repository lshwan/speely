---
title: "CI Validate triggers: push only on dev/main, PRs via pull_request"
author: Shlee472
date: 2026-10-19
branch: lshwan/ci-trigger-dedupe
cost: { minutes: 1, tokens: 43413 }
touches:
  - ".github/workflows/check.yml"
  - AGENTS.md
---

## Decided
`.github/workflows/check.yml` triggers on `push` to `dev`/`main` only, plus `pull_request` (user-approved). Feature branches are validated once, via their PR. A plain `on: [push, pull_request]` ran every job, including the Android build, twice per push to a branch with an open PR.

## Tried and ruled out
Nothing else; the trigger block was specified by the user verbatim.

## Watch out
- A feature branch pushed without an open PR now gets no CI. Open the PR to get checks.
- `gh run list --branch <b>` can return `[]` for a few seconds right after `gh pr create`; feeding that into `gh run watch $(...)` with an empty id hangs. Read the run id once it appears, then watch it.
- `trail check` flags `AGENTS.md:18` (`--prompt "<brief>"`) as "pass code" on any branch cut from dev at 5b59a3c; it is prose about orca briefs, not code passing.
