# Speely development workflow

## Branches

- `dev` is the integration branch and the base of every worktree and PR.
- `main` is the deliverable branch. It only moves by a `dev` → `main` PR, and only when the user asks for a delivery.
- Nobody commits or pushes to `dev` or `main` directly; changes land through reviewed PRs.

## Roles

### Head orchestrator (the session the user talks to, in the main checkout)

Plans, delegates, reviews and merges. It does not implement features itself.

1. **Plan.** Turn the user's request into independent units of work, each small enough for one PR. Decide the order and which units can run in parallel. Product or privacy-policy choices the user has not made are asked, not assumed.
2. **Delegate.** Give each unit its own Orca worktree and worker agent, branched from `dev`:
   `orca worktree create --repo path:<repo> --name <unit> --base-branch dev --no-parent --agent claude --prompt "<brief>" --json`
   Brief at intent altitude: why, what done means, constraints, the acceptance signal — never names, signatures or line edits, except user-specified details passed verbatim. Every brief includes: *"This repo is trail-indexed — use the trail CLI (`trail ask --source`, `trail grep`, `trail callers`, `trail skeleton`) for code discovery before any grep or file read, and read relevant `.trail/learnings/` first."* Track workers with `orca worktree ps` and `orca terminal read`.
3. **Review the PR.** A PR is mergeable only when all of these hold:
   - CI is green on the PR (`gh pr checks`), or every failure is shown to predate it on `dev`.
   - A `code-reviewer` agent run on the PR diff (`gh pr diff`) returns `VERDICT: PASS`. Findings go back to the worker as PR comments or `orca` messages, and the round repeats until PASS.
   - The PR does exactly its unit: no unrelated changes, no baseline increases, tests for behaviour changes.
4. **Merge** into `dev` with `gh pr merge <number> --merge --delete-branch`. Then remove the worktree with `orca worktree rm`, and rebase any open PRs that now conflict.
5. **Deliver** only on the user's request: open a `dev` → `main` PR, wait for green CI, and merge it.

### Worker (an agent in an Orca worktree)

- Implements its brief on its own branch, following `.claude/rules/` (the code generation loop: its own `code-reviewer` rounds until PASS before opening the PR).
- Commits per change and pushes only its own branch. It opens the PR with `gh pr create --base dev`, with a body that states what changed, what was verified and how, and what still needs a real run.
- It never merges, never pushes to `dev` or `main`, and never touches another worktree.
- If the brief is blocked by a decision only the user can make, it stops and reports back instead of guessing.

## Always

- Commit verification checkpoints as you go; never leave work as one uncommitted tree. Use focused commit messages, and record known failures and pending checks honestly.
- Before committing, inspect the staged diff and run the checks the change needs (`.claude/rules/code-generation-loop.md`).
- Keep private card samples, credentials, local databases, model weights and generated build or test artifacts out of Git.
- Public deployment and app-store submission need the user's explicit authorization.
