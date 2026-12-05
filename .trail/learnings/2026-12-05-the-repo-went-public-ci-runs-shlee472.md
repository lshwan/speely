---
title: "The repo went public: CI runs only on GitHub-hosted runners and up to ten worktrees run at once"
author: Shlee472
date: 2026-12-05
branch: lshwan/harness-pstack-native
id: l-f267defd
scope: repo
status: active
replaces: l-8c301dcb
src: agent
touches:
  - docs/process/environments.md
  - docs/process/orca-worktree-lifecycle.md
  - AGENTS.md
---

## Decided
- Supersedes the 2026-12-02 "CI runs on GitHub-hosted runners" learning. On 2026-12-05 the user made the repository public, after GitHub refused hosted jobs for a billing problem on the private repo. Hosted minutes are now free, and CI runs only on GitHub-hosted runners.
- The Mac's self-hosted runner was deregistered from the repository, and the user uninstalled its launchd service. It is not a fallback while the repository is public: a self-hosted runner executes any pull request's code, fork PRs included, on the Mac.
- With CI free and parallel, the user raised the Orca worktree limit from three to ten (AGENTS.md step 3, MAX_WORKTREES in worktree-status.py).
- Before going public, the full history was scanned (gitleaks over every commit, plus a pattern sweep for emails, card, phone and ID numbers); it held no secrets or card data. Commit author emails are public; the user accepted that.

## Tried and ruled out
- `SPEELY_CI_RUNNER=self-hosted` as the answer to the billing refusal: it worked, but one runner serialises every PR, and it cannot stay once the repo is public.

## Watch out
- The e2e worker count was sized for 2-vCPU private-repo runners; public-repo hosted runners are larger, so re-measure before raising it.
- worktree-status.py reports queued jobs without a FAIL when no self-hosted runner is registered; registering one again brings back the idle-runner check.
- Fork PRs get no repository secrets, so their browser-e2e (real Jev key) fails by design.
