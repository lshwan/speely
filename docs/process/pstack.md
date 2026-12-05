---
description: "pstack (Lauren Tan's agent workflow skills: /poteto-mode, how, architect, interrogate, tdd, unslop, principle-*, poteto-agent) vendored into .claude/: what was adopted, adapted or left out and why, how the repo binds it and which invariants it keeps, and how to update it to a newer upstream commit."
---

# pstack

pstack is Lauren Tan's (poteto's) agent workflow harness: the `/poteto-mode`
router and its playbooks, workflow skills (`how`, `why`, `architect`, `arena`,
`swarm`, `interrogate`, `tdd`, `unslop`, `no-comments`, `blast-radius`,
`create-verification-skill`, …), the `principle-*` skills, and the
`poteto-agent` and `comment-sicko` subagents. It is vendored here so every
Claude Code session in the repo can run `/poteto-mode <task>` and spawn
`poteto-agent`.

## Source

| What          | Value                                                                                    |
| ------------- | ---------------------------------------------------------------------------------------- |
| Upstream      | `https://github.com/cursor/plugins/tree/main/pstack`                                     |
| Pinned commit | `4d5593ed7f5d978ab643800443aad3d8c131d289` (pstack `0.15.49`)                            |
| Licence       | MIT, Copyright (c) 2026 Lauren Tan, kept at `.claude/skills/poteto-mode/LICENSE`         |
| Import commit | The first commit of this adoption, `harness: import pstack skills and agents verbatim …` |

The community Claude Code port (`michael-denyer/pstack-claude`, MIT, Copyright
(c) 2026 Michael Denyer) was read for how it mapped the Cursor-only pieces. No
text or code was copied from it; upstream now ships its own Claude Code adapter,
vendored as `poteto-mode/references/claude-code.md`.

## How it relates to the harness

pstack is the workflow. Every session and every worker runs under
`/poteto-mode` and follows the playbook its task matches; the repo's own files
bind pstack's names to this repo and add the invariants no playbook overrides.
`.claude/skills/poteto-mode/references/speely.md` holds both; playbooks and
skills whose text names a Cursor tool or path carry a one-line **In this
repo:** binding. The order of authority:

The order of authority, with the full invariant list, lives in one place:
`.claude/skills/poteto-mode/references/speely.md`. In short: the user, then
the invariants (coding style with the logging and privacy rules, device and log
rules, trail first, `AGENTS.md` Always, the live beta, who runs what, the
process limits and the merge gate), then pstack, then the bindings.

The main bindings:

- **Roles.** The head orchestrator runs the user's playbook and delegates
  product code to Orca workers; `poteto-agent` serves reading, design and
  review. Workers run their playbook end to end and open the PR.
- **Branches and PRs.** Orca worktrees off `dev`, PRs to `dev` titled
  `<area>: <subject>`, landed only by the head orchestrator with
  `gh pr merge <number> --merge --delete-branch --match-head-commit <sha>`
  (`AGENTS.md` step 5). pstack's `main` trunk, Conventional
  Commits titles, `--squash`, Origin, Graphite and Cursor cloud agents map to
  that or drop out.
- **Merge gate.** Shipping's: the PR's checks pass and an independent verdict
  (`code-reviewer` `VERDICT: PASS`) covers its current head. A verdict covers a
  patch, so a rebase with an unchanged `git patch-id` keeps it. Docs-only PRs
  need no verdict.
- **Questions.** None. `AskUserQuestion` is denied in `.claude/settings.json`,
  as `worker.md` asks. Reversible choices are made and reported; an open
  product or privacy choice is left out or taken the most private reversible
  way, and reported.
- **Verification and long runs.** pstack's control skills map to Vitest, single
  Playwright specs and the head orchestrator's suite, device and staging runs;
  `watch-pr` maps to `/loop` + `task-monitor` + `worktree-status.py`.
- **Models.** No `/setup-pstack`, no file in `~/.claude`. `speely.md` maps
  pstack's slugs to `Agent` calls (`opus`/`fable` with an `effort`); Gemini
  panel seats run on the session model.
- **Trail.** Briefs carry the trail line; `reflect` and friends save lessons
  with `trail note`, never by editing a learning.

## Hooks

No pstack hook is installed. `/poteto-mode` is the default through `AGENTS.md`,
which every session loads: a session started without it reads
`.claude/skills/poteto-mode/SKILL.md` before its first task. The port's
SessionStart routing hook was left out because `AGENTS.md` already says it, and
a second voice would drift from it.

The existing `context-router` hook needed one change. Measured before it, the
router nominated `poteto-agent` as owner of a plain refactor prompt (0.88) and
listed about ten pstack skills ranked above `code-generation-loop.md`, which the
router's 9500-character limit drops first. It now leaves out any skill or agent
whose frontmatter says `disable-model-invocation: true`: every pstack skill
already does, since the Skill tool refuses them, and `poteto-agent` and
`comment-sicko` were given the line. Per-prompt latency was unchanged
(0.25–0.4 s with or without the skills).

## Left out

| Upstream piece                                                           | Why                                                                                                                        |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `statechart`, `create-/maintain-formal-verification-skill`               | A TLA+/Lean 4 toolchain (90 scripts, 5 MB of corpus); the repo has no TLA+ or Lean.                                        |
| `setup-pstack`                                                           | Writes a model rule into `~/.claude/rules/`, outside the repo. `speely.md` holds the model mapping instead.                |
| `make-bot-ui`                                                            | Builds a page that wakes a Grok bot through a Cursor routine webhook; no such runtime here.                                |
| `poteto-mode/scripts/` (`watch-pr`, `bootstrap.ts`, `worktree-audit.sh`) | Executable code outside the repo's lint, format and review; `task-monitor` and `worktree-status.py` cover the same ground. |
| `show-me-your-work/scripts/log.sh`                                       | Same reason; the skill now says to append rows with `printf`.                                                              |
| `automations/`, `docs/guide/`, `assets/`, plugin manifests               | Cursor Automations, images and Cursor packaging. The guide is linked upstream at the pinned commit.                        |

## Updating to a newer upstream commit

The import commit is the unmodified upstream text, so an update is a three-way
merge of upstream's own diff onto the adapted files:

1. Clone upstream into the session scratchpad and diff the pinned commit to the
   new one, limited to the vendored paths:
   `git -C <clone> diff <pinned> <new> -- pstack/skills pstack/agents pstack/docs/harness/claude-code.md`.
2. Rewrite the paths (`pstack/skills/` → `.claude/skills/`, `pstack/agents/` →
   `.claude/agents/`, `pstack/docs/harness/claude-code.md` →
   `.claude/skills/poteto-mode/references/claude-code.md`), drop hunks for the
   left-out pieces, and apply with `git apply -3` on a branch off `dev`.
3. Resolve conflicts in favour of the **In this repo:** bindings. Check new
   upstream text for fresh clashes with the invariants and bindings
   (merge, branch, review-gate, autonomy, model and path assumptions), map each
   in `speely.md`, and confirm every new skill still carries
   `disable-model-invocation: true` or decide on purpose that the router may
   suggest it.
4. Update the pinned commit above, then run the load check below and land it as
   a harness PR through the Shipping gate (`AGENTS.md` step 4).

## Checking it loads

- **Skills:** call the Skill tool with a pstack skill's name. A loaded one is
  refused with "cannot be used with Skill tool due to
  disable-model-invocation"; a missing one returns "Unknown skill". Skills added
  mid-session are picked up live.
- **Agents:** a session sees agent files only from its start. In a fresh session
  run `claude -p "List every subagent_type your Agent tool accepts"` and look
  for `poteto-agent` and `comment-sicko`.
- **The router:** `npx vitest run tests/tooling/context-router.test.ts`.
- **End to end:** in a fresh session, `/poteto-mode` with a read-only question
  (for example, which function filters the context-router catalogue).
