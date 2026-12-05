---
title: "pstack is the workflow; the repo keeps invariants and binds pstack's names"
author: Shlee472
date: 2026-12-05
branch: lshwan/harness-pstack-native
id: l-f1f75244
scope: repo
status: active
replaces: l-49cd3cc7
src: agent
touches:
  - AGENTS.md
  - docs/process/orchestration.md
---

## Decided
- Supersedes "pstack is vendored as slash-only project skills that defer to AGENTS.md and the rules". At the user's request (2026-12-05, "refactor for full pstack friendly harness") the order of authority flipped: the user, then the repo's invariants, then pstack (/poteto-mode, playbooks, worker.md, principles), then the bindings.
- Invariants (poteto-mode/references/speely.md): coding-style.md with its logging and privacy rules, device-cloud-logs.md, trail first, AGENTS.md Always, the live-beta rule, who runs what, the process limits (10 Orca slots, only the head orchestrator merges, workers never push dev/main or touch other worktrees, side discoveries go to the orchestrator), the merge gate. Changing them needs the user's go.
- A binding replaces the pstack step it maps, in substance, not only its tool name.
- Merge gate = pstack Shipping: checks pass + independent verdict (code-reviewer PASS) on the current head. A verdict survives a rebase only when `git diff $(git merge-base origin/dev <head>) <head> | git patch-id --stable` is unchanged; stricter than Shipping step 3. Docs-only (every file under docs/ or a .trail/learnings note) needs no verdict; harness files always do.
- AskUserQuestion is denied in .claude/settings.json; reversible choices are made and reported; an open product or privacy choice is left out or taken the most private reversible way and reported. /poteto-mode is the default via AGENTS.md (a session reads its SKILL.md, since the Skill tool refuses pstack entries by design).
- The user's defaultMode bypassPermissions lives in .claude/settings.local.json, not the shared file.

## Tried and ruled out
- Merging without CI because the verdict "replaces" it: Shipping requires both checks and the verdict.
- Path-scoped CI per PR: the user chose to keep CI as is (2026-12-05).
- A SessionStart routing hook: AGENTS.md already says it; two voices would drift.

## Watch out
- staging.sh is billable and drives the test phone: the orchestrator runs it only when the user asked for a staging run.
- interrogate, bugbot-triage, create-verification-skill and automate-me say "ask the user" upstream; their In-this-repo bindings must survive an upstream update.
