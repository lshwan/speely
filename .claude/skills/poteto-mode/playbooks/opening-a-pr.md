### Opening a PR

Invoked at the end of every other playbook.

Work from your Orca worktree off `dev` (or the stacked parent's branch), and keep unrelated work out of it. Rebase into small, landable commits. Before opening, run **no-comments**, the `code-reviewer` loop until `VERDICT: PASS`, the checks in `.claude/rules/code-generation-loop.md`, and `trail check`.

Title: `<area>: <subject>`, matching this repo's PRs, naming a real symbol when one carries the change. Body: a one-minute briefing under 40 lines with these `##` headings in order, dropping empty ones: `## Why`, `## What changed`, `## Scope`, `## Tradeoffs` (only rejected alternatives a reviewer would otherwise ask about), `## Blast Radius`, `## Verification`. Verification says what was verified and how, and what still needs a real run, with its command.

Stack follow-ups only as `AGENTS.md` step 2 allows: a stacked unit opens its PR after its parent merged and it rebased onto `origin/dev`. Open PRs ready with `gh pr create --base dev`, without `--draft`. Opening a PR does not start a babysit, and only the head orchestrator merges.
