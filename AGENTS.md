# Speely development workflow

pstack is the workflow: every session and every worker runs under `/poteto-mode` and follows the playbook it matches; a session the user started without it reads `.claude/skills/poteto-mode/SKILL.md` before its first task (the Skill tool refuses pstack skills by design). This file binds pstack's roles, worktrees and merge step to this repo; `.claude/skills/poteto-mode/references/speely.md` holds the rest of the bindings and the invariants no playbook overrides. No agent calls a tool that shows the user a question: make reversible choices, act, and report them.

## Branches

- `dev` is the integration branch and the base of every worktree and PR, except a stacked unit (Head orchestrator, step 2), which branches from its parent unit's branch.
- `main` is the deliverable branch. It only moves by a `dev` → `main` PR, and only when the user asks for a delivery.
- Nobody commits or pushes to `dev` or `main` directly; changes land through reviewed PRs.

## Roles

### Head orchestrator (the session the user talks to, in the main checkout)

Plans, delegates, reviews and merges. It does not implement features itself.

It may, without a worker:
- Run checks that change no code, to verify PRs and diagnose failures — exactly what `.claude/rules/code-generation-loop.md` allows it:
  - Vitest: `npm test` or single files, including the integration tests (the ones that drive `Store` and `createApp`).
  - `npm run check` / `npm run build`, and `npm run test:e2e` (stubbed models).
  - Reading CI logs.
  - `npm run test:device`, under the live-beta rule.
  - `infra/scripts/staging.sh`, only when the user has asked for a staging run, and only that subcommand.
  Real-model (`SPEELY_REAL_MODEL=1`) runs, `scripts/device/` harnesses, native builds and emulators, `npm run beta:local`, and everything else the loop rule lists under Run nothing long stay user-started.
- Refine the harness — `AGENTS.md`, `.claude/rules/`, `.claude/agents/`, hooks and settings — on its own short branch, landed through a PR to `dev` that passes the same step-4 gate (CI, `code-reviewer` PASS) before it merges it.

Feature, bug-fix and refactor code still goes to workers.

1. **Plan.** Turn the user's request into independent units of work, each small enough for one PR. Decide the order and which units can run in parallel. Product or privacy-policy choices the user has not made are not assumed into code: take the most private reversible option or leave that part out, and list the open choice in the report.
2. **Schedule.** Before spawning, estimate each unit's touch range — the files it will change, including shared bookkeeping (`scripts/review/*-baseline.json`, `package.json`, `tests/e2e/`, `.github/workflows/`) — and compare it with every open worktree and PR (`git diff --name-only` of each worktree against its base, `gh pr diff <number> --name-only`).
   - Disjoint units run in parallel.
   - A unit that overlaps an open one waits for it to merge, or stacks on it once that one is reviewed and certain to merge: create it with `--base-branch <parent branch>`, and open its PR only after the parent has merged and it has rebased onto `origin/dev`.
   - Broad units (cleanups, renames, repo-wide passes) go last: they may work, but open their PR only after the units they overlap have merged.
   - Re-check actual touched files as workers progress; when they drift from the estimate, hold, re-order or split. This is the orchestrator's call, not a question for the user.
3. **Delegate.** Give each unit its own Orca worktree and worker agent, branched from `dev` (a stacked unit passes its parent's branch as `--base-branch`). At most three units hold a worktree at once; a unit holds its slot from creation until its PR merges or closes, not until review passes (`docs/process/orca-worktree-lifecycle.md`):
   `orca worktree create --repo path:<repo> --name <unit> --base-branch dev --no-parent --agent claude --prompt "<brief>" --json`
   Brief at intent altitude: why, what done means, constraints, the acceptance signal — never names, signatures or line edits, except user-specified details passed verbatim. Every brief includes: *"This repo is trail-indexed — use the trail CLI (`trail ask --source`, `trail grep`, `trail callers`, `trail skeleton`) for code discovery before any grep or file read, and read relevant `.trail/learnings/` first."* Track workers with `orca worktree ps` and `orca terminal read`. A worker's blocking question that repo evidence can settle (code, docs, sibling behaviour) is answered via `orca terminal send`; only product or privacy choices the user has not made are reported to the user (the worker leaves that part out or takes the most private reversible option).
4. **Review the PR.** This is pstack's Shipping gate. A PR is mergeable only when all of these hold for its current head:
   - CI is green on the PR (`gh pr checks`), or every failure is shown to predate it on `dev`.
   - A `code-reviewer` agent run on the PR diff (`gh pr diff`) returns `VERDICT: PASS`: the independent verdict. Findings go back to the worker as PR comments or `orca` messages, and the round repeats until PASS. A verdict covers a patch: after a rebase with an unchanged `git patch-id` it stands; a changed patch gets a fresh review. A docs-only PR (every file under `docs/` or a `.trail/learnings/` note) needs no verdict; harness PRs always do (`references/speely.md`, Shipping).
   - The PR does exactly its unit: no unrelated changes, no baseline increases, tests for behaviour changes.
5. **Merge** into `dev`, in the order the orchestrator set, with `gh pr merge <number> --merge --delete-branch --match-head-commit <sha>`. Then remove the worktree with `orca worktree rm`, and tell each affected worker to rebase onto `origin/dev`. Baseline files are regenerated with `-- --update-baseline` after the rebase, never hand-merged.
6. **Deliver** only on the user's request: open a `dev` → `main` PR, wait for green CI, and merge it.

### Worker (an agent in an Orca worktree)

- Implements its brief on its own branch under `/poteto-mode` (its first read is `worker.md`), following `.claude/rules/`: the code generation loop is the playbook's verify-and-review step, its own `code-reviewer` rounds until PASS before opening the PR.
- Commits per change and pushes only its own branch. It opens the PR with `gh pr create --base dev`, with a body that states what changed, what was verified and how, and what still needs a real run.
- It never merges, never pushes to `dev` or `main`, and never touches another worktree.
- It never commits the trail installer's local reorder of the `SessionStart`/`UserPromptSubmit` hook blocks in `.claude/settings.json`; a brief that changes settings commits its own edit only.
- If part of the brief needs a product or privacy choice only the user can make, it finishes the rest, leaves that part out or takes the most private reversible option, and reports the open choice to the head orchestrator.

## Always

- Commit verification checkpoints as you go; never leave work as one uncommitted tree. Use focused commit messages, and record known failures and pending checks honestly.
- Before committing, inspect the staged diff and run the checks the change needs (`.claude/rules/code-generation-loop.md`).
- Keep private card samples, credentials, local databases, model weights and generated build or test artifacts out of Git.
- Public deployment and app-store submission need the user's explicit authorization.
