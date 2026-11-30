# pstack in Speely

pstack is vendored here from `cursor/plugins` (see `docs/process/pstack.md`). It
runs inside this repo's harness, not beside it. Order of authority, highest
first:

1. The user's direct instructions.
2. `AGENTS.md`: branches, roles, the review gate, Orca worktrees.
3. `.claude/rules/`: the code generation loop, trail first, coding style,
   device and log rules, watching long-running work; and this repo's own agent
   files (`.claude/agents/code-reviewer.md`, `.claude/agents/task-monitor.md`),
   which set those agents' bar.
4. This file.
5. Everything else under the pstack skills and agents.

When a pstack step contradicts 1 to 4, do what they say and name the swap in
one line of your reply: `Speely: <pstack step> → <what you did>`. Do not stop
or ask because of the swap. If following pstack would mean changing a rule in
`AGENTS.md` or `.claude/rules/`, do not change it: report the exact rule and the
conflict to the user.

Read `references/claude-code.md` for the Cursor → Claude Code names. Where it
and this file disagree, this file wins.

## Roles

- **Head orchestrator** (the session the user talks to, in the main checkout):
  pstack's "delegate the implementation to a subagent" means an Orca worker per
  `AGENTS.md` step 3, with a brief at intent altitude. The orchestrator may
  spawn `poteto-agent` for reading, research, design sketches (`architect`,
  `arena` candidates that are not pushed), and reviews, never for feature,
  bug-fix or refactor code that lands. It merges; workers never do.
- **Worker** (an agent in an Orca worktree): runs the playbook itself and may
  spawn `poteto-agent` for parts of its own branch. Never merges, never pushes
  to `dev` or `main`, never touches another worktree.
- A `poteto-agent` inherits the role of the session that spawned it.
- `code-reviewer` and `task-monitor` are not pstack agents. Their briefs never
  carry `worker.md`'s "Read worker.md" line, and nothing in `worker.md` narrows
  their bar: the reviewer still flags everything its file asks for, and
  `task-monitor` stays read-only and makes no choices.

## Branches, worktrees and PRs

| pstack says                                             | In this repo                                                                                                                                                                                 |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Worktree off trunk / `main`                             | Orca worktree off `dev` (`AGENTS.md` step 3); a stacked unit uses its parent's branch as `--base-branch`.                                                                                    |
| Diff "against `main`" / "the base branch, default main" | Against `origin/dev`, or the stacked parent's branch.                                                                                                                                        |
| PR title `type(scope): subject`                         | `<area>: <subject>`, matching recent PRs (`ios suite: …`, `staging: …`, `harness: …`).                                                                                                       |
| PR body headings                                        | Keep them, and the body must say what changed, what was verified and how, and what still needs a real run.                                                                                   |
| Open the PR when the code is ready                      | Only after `code-reviewer` returns `VERDICT: PASS` and `trail check` passes; `gh pr create --base dev`.                                                                                      |
| `gh pr merge --squash`, `origin pr merge`, `--auto`     | Head orchestrator only: `gh pr merge <number> --merge --delete-branch`, after the `AGENTS.md` step 4 gate.                                                                                   |
| Force-push, retarget, rebase someone else's branch      | A worker force-pushes only its own branch with `--force-with-lease`; nobody touches another worker's branch.                                                                                 |
| Any commit (`wip:`, per-fix, "commit liberally")        | Only on your own unit branch in your Orca worktree, staging only the files you changed; never `.claude/settings.json` or `.trail/` installer churn. On `dev` or `main` nothing is committed. |
| Graphite (`gt`), Origin (`origin pr`)                   | Not used. `gh` only.                                                                                                                                                                         |
| Cursor cloud agent as PR owner or verifier              | An Orca worker owns a PR. A verifier is a fresh `code-reviewer` or `poteto-agent` run, never the author.                                                                                     |
| Spawn N owners in parallel                              | At most three units hold an Orca worktree at once, scheduled by touch range (`AGENTS.md` steps 2 and 3).                                                                                     |
| `isolation: "worktree"` for arena, swarm or interrogate | Allowed for scratch candidates: never pushed, never a PR, and they do not count against the three Orca slots.                                                                                |

## The review gate

pstack's gates are additions, never substitutes:

- `code-reviewer` until `VERDICT: PASS` (`.claude/rules/code-generation-loop.md`)
  is the only exit for code. `interrogate`, `arena`'s cross-judges, `no-comments`,
  `blast-radius` and swarm verifiers may run before it; none of them replaces it.
- `worker.md`'s "add no check, gate, sign-off or review round above the
  kickoff" does not lift the loop, the checks in `.claude/rules/` or the
  `AGENTS.md` step 4 gate. They are always part of the bar.
- `/deslop` (Cursor `cursor-team-kit`) does not exist here. Before review, run
  `no-comments` and, if you want a cleanup pass, the built-in `/simplify`; the
  coding style in `.claude/rules/coding-style.md` is the standard either way.
- Tests land with every behaviour change or bug fix, whatever the `tdd` skill's
  "use only when asked" says (`code-generation-loop.md`, Verification).
- Comments follow `.claude/rules/coding-style.md` (Comments). Its one-line
  footgun warnings (a WebView gap, a SQLite transaction boundary, a race with a
  late response, a privacy invariant) are kept even when they are about our own
  code; Comment Sicko may flag them, but does not delete them.

## Verification surfaces

pstack's "drive the real surface with the control skill" (`control-ui`,
`control-cli`, a Cursor cloud agent) maps to:

- Vitest (`npx vitest run tests/<layer>/<file>`) and a single Playwright spec
  (`npx playwright test tests/e2e/<name>.spec.ts --project=desktop`): run them.
- `npm run check`, `npm run build`, `npm run test:e2e`: head orchestrator only.
- Real-model runs, `scripts/device/` harnesses, native builds, emulators,
  `npm run beta:local`: user-started. Say so and give the command.
- `npm run test:device` (head orchestrator only) is the one sanctioned path
  onto the phone, under `.claude/rules/device-cloud-logs.md`. Never the user's
  live beta, its 4183 server or its ledger.

"Reproduce it yourself before asking" stops at these lines: past them, report
the command the user should run.

## Watching long work

pstack's `/loop` + `watch-pr` (`babysit`, `shipping`, `autopilot-*`,
`autonomous-run`) maps to `/loop` + the `task-monitor` subagent running
`python3 .claude/scripts/worktree-status.py`, per
`.claude/rules/watching-long-running-work.md`. `watch-pr`, `bootstrap.ts` and
`worktree-audit.sh` are not vendored. Bugbot and Cursor Automations are absent:
skip those steps with one line.

## Autonomy

- pstack's "external actions proceed without asking" does not apply to anything
  outward-facing beyond this repo's own branch and PR: public deployment and
  app-store submission need the user's explicit go (`AGENTS.md`, Always), and
  so do messages to people.
- "Never block on the human" holds for reversible engineering choices. Product
  and privacy-policy choices the user has not made are asked, not assumed
  (`AGENTS.md` step 1, `code-generation-loop.md` Scope).
- Long runs follow `code-generation-loop.md`'s "Run nothing long" list.
- Scope stays the brief's. A side discovery (a broken skill, a related bug, a
  flaky verifier, tooling drift) is reported to the head orchestrator as a
  candidate unit, never fixed or opened as an extra PR by the worker
  (`AGENTS.md`, Worker; `code-generation-loop.md`, Scope). Harness and skill
  fixes go through the orchestrator's own harness branch.

## Code discovery and learnings

- trail first (`.claude/rules/code-exploration.md`): `how`, `why`, `recall`,
  `blast-radius`, `architect` and every subagent brief start with `trail ask`,
  `trail grep`, `trail callers` or `trail skeleton`, never a raw grep.
- Put this line in every subagent brief: _"This repo is trail-indexed — use the
  trail CLI (`trail ask --source`, `trail grep`, `trail callers`,
  `trail skeleton`) for code discovery before any grep or file read, and read
  relevant `.trail/learnings/` first."_
- `reflect`, `correct` and `automate-me` route a durable lesson to
  `trail note` (decisions, footguns) or to a skill edit on a PR. A rule change
  goes to the user (`docs/process/rules-and-learnings.md`). Never edit an
  existing learning.

## Models

There is no `/setup-pstack` and no `~/.claude/rules/pstack-models.md`: nothing
is installed outside the repo. Map pstack's model slugs this way, and omit
`model` whenever a row says so:

| pstack role or slug                                       | `Agent` call                                                 |
| --------------------------------------------------------- | ------------------------------------------------------------ |
| `claude-opus-5-5-xhigh-fast` (code, prose, judgment)      | `model: "opus"`, `effort: "xhigh"`                           |
| `claude-opus-5-5-high-fast` (mechanical edits, verifiers) | `model: "opus"`, `effort: "high"`                            |
| `claude-fable-5-2-high` (panel seat)                      | `model: "fable"`, `effort: "high"`                           |
| `gemini-*` (panel seat)                                   | Omit `model`; the seat runs on the session model. Say so.    |
| `code-reviewer`, `task-monitor`                           | Use their own files' `model`; pstack does not override them. |

## Paths

- Skills live in `.claude/skills/<name>/SKILL.md`, agents in `.claude/agents/`.
  They are project skills, so commands take no `pstack:` prefix:
  `/poteto-mode`, `/how`, `subagent_type: "poteto-agent"`.
- Scratch files, resume notes and decision logs go in the session scratchpad,
  or `reports/` when they must outlive it; never `/tmp` and never tracked.
- `docs/guide/` is not vendored: link
  `https://github.com/cursor/plugins/tree/<pinned commit>/pstack/docs/guide`
  with the commit from `docs/process/pstack.md`.
- Left out: `statechart`, `create-formal-verification-skill`,
  `maintain-formal-verification-skill`, `setup-pstack`, `make-bot-ui`,
  `poteto-mode/scripts/`, `show-me-your-work/scripts/`. A step that needs one
  is skipped with one line.
