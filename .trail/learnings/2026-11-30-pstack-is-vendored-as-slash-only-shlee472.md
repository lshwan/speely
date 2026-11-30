---
title: pstack is vendored as slash-only project skills that defer to AGENTS.md and the rules
author: Shlee472
date: 2026-11-30
branch: lshwan/pstack-harness
cost: { minutes: 16, tokens: 256374 }
id: l-49cd3cc7
scope: repo
status: active
src: agent
touches:
  - docs/process/pstack.md
  - docs/process/rules-and-learnings.md
  - tests/tooling/context-router.test.ts
  - AGENTS.md
---

## Decided
- pstack (cursor/plugins, Lauren Tan, MIT) is vendored as project skills and agents under .claude/, pinned to an upstream commit, with the first commit an unmodified copy so later upstream diffs apply with `git apply -3`.
- The harness wins: AGENTS.md, then .claude/rules/, then poteto-mode/references/speely.md, then pstack. Clashing pstack text carries an "In this repo:" note or an in-place edit rather than being left to contradict the harness.
- pstack's review gates (interrogate, arena judges, swarm verifiers, no-comments) add to the code-reviewer loop and never replace it; worker.md's "add no review round above the kickoff" does not lift it.
- No pstack hook. The community port's SessionStart hook routes all multi-file work into /poteto-mode, which would override the orchestrator/worker split.
- Models map in speely.md, not via /setup-pstack, because that writes into ~/.claude.
- `.claude/skills/poteto-mode/SKILL.md` makes every spawned agent's kickoff start with "Read worker.md". That line is never put in a `.claude/agents/code-reviewer.md` or `.claude/agents/task-monitor.md` brief: those agents keep the bar their own files set, and `.claude/skills/poteto-mode/references/speely.md` ranks those files above pstack.
- `.claude/skills/poteto-mode/playbooks/autonomous-run.md` step 4: a worker's side discoveries go to the head orchestrator as candidate units; the worker never fixes them or opens extra PRs. Skill and harness fixes go through the orchestrator's harness branch.

## Tried and ruled out
- Vendoring pstack's scripts (watch-pr, bootstrap.ts, worktree-audit.sh, statechart's TLA+/Lean toolchain): executable code outside the repo's lint, format and review, and the repo's format check would sweep the TS/JS. task-monitor + worktree-status.py cover watching.
- Proving the load with `claude -p` from an Orca worker: the CLI's login for the Orca profile had expired. The Skill tool's refusal text ("cannot be used ... due to disable-model-invocation" vs "Unknown skill") shows a skill was discovered; new agent files need a fresh session.

## Watch out
- The context-router hook lists every project skill and agent to Jev. Without a filter it nominated poteto-agent as owner of plain refactors and ranked slash-only pstack skills above code-generation-loop.md, which its 9500-character limit then drops first. It now skips any document with `disable-model-invocation: true`; keep that line on every vendored pstack skill and on poteto-agent and comment-sicko.
- Claude Code's agent parser ignores `disable-model-invocation` (it reads tools, model, effort, permissionMode, background, isolation, …), so on agents it is a router-only marker and does not hide them from the Agent tool.
- Agent definitions added mid-session are not picked up by the running session; skills are.

In the code: .claude/skills/poteto-mode/references/speely.md, docs/process/pstack.md, .claude/hooks/context-router.py (is_invoked_only_by_name), tests/tooling/context-router.test.ts.
- `.claude/skills/poteto-mode/worker.md` says "hold or block only for a failing run or a user-facing bug", "add nothing above the kickoff" and "make any choice you can undo". Read by code-reviewer, that silently lowers the bar the merge gate relies on; read by task-monitor, it licenses actions from a read-only watcher.
- pstack's autonomous-run and `.claude/skills/poteto-help/SKILL.md` invite "fix it yourself in its own PR", which breaks one-unit-per-PR. Check new upstream text for the same pattern on every update.
