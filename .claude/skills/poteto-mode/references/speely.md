# pstack in Speely

pstack is this repo's workflow. Every session and every worker runs under
`/poteto-mode`: match the task to a playbook, follow its steps and principles.
This file binds pstack's names to this repo (`docs/process/pstack.md` says what
was vendored and why). Order of authority, highest first:

1. The user's direct instructions.
2. **The repo's invariants**: what must not bend whichever playbook runs.
   - `.claude/rules/coding-style.md`: naming, types, structure, money as
     integer won, prohibited patterns, the logging and privacy rules.
   - `.claude/rules/device-cloud-logs.md`: the production watch and the
     logs every device and staging run must leave.
   - `.claude/rules/code-exploration.md`: trail before grep.
   - `.claude/rules/design.md`: the user's design rules (visuals over
     sentences, one screen per plain page, the login layout), recorded in
     `PRODUCT.md` and `DESIGN.md`. The Impeccable design skill is bound by
     `.claude/skills/impeccable/reference/speely.md`.
   - `AGENTS.md`, Always: no secrets or private data in Git, no deploy, store
     submission or production change without the user's go.
   - The live beta: never the user's S24 beta install, its port-4183 server or
     its ledger, outside `npm run test:device` (`code-generation-loop.md`).
   - Who runs what: the Verification surfaces below and "Run nothing long" in
     `code-generation-loop.md`.
   - The process limits: at most ten Orca worktrees; only the head
     orchestrator merges, with `gh pr merge <number> --merge --delete-branch
     --match-head-commit <sha>`; workers never merge, never push to `dev` or
     `main`, never touch another worktree; a side discovery goes to the head
     orchestrator (Scope below); the merge gate (Shipping below).
   - Changing any of these invariants, or the files that hold them
     (`AGENTS.md`, `.claude/rules/`, this file), needs the user's go: the head
     orchestrator proposes it, and lands it on a harness PR only after the
     user agrees.
3. **pstack**: `/poteto-mode`, its playbooks, `worker.md`, the principles and
   the workflow skills.
4. **The bindings** below and the process rules that implement pstack steps
   here: `AGENTS.md` (roles, slots, merge), `code-generation-loop.md` (the
   verify-and-review step), `watching-long-running-work.md` (Babysit).

A binding replaces the pstack step it maps, in substance as well as in tool
or path: use it without comment. If a pstack step would break an invariant, keep the
invariant and say so in one line: `Speely: <pstack step> → <what you did>`.

## Questions

No agent calls a tool that shows the user a question (`AskUserQuestion` is
denied in `.claude/settings.json`), matching `worker.md`. A skill step that
says to ask (interrogate's unclear intent, bugbot-triage's `ask`, a
verification skill's unobservable facts) becomes: state your reading, act on
it, and list it in the report. A skill the user runs to capture their own
preferences (`automate-me`) asks in plain text in the reply. Make any choice you can undo,
then say what you chose and why. A product or privacy-policy choice the user
has not made is not assumed into code: take the most
private reversible option or leave that part out, finish the rest, and list
the open choice in your report. Stop only for a deploy, deleted data, a
force-push to a shared branch, or a message to someone outside the run.

## Outward-facing actions

Reversible work inside the repo's own branches and PRs proceeds without asking.
Anything that leaves them needs the user's explicit go: a deploy, a store
submission, a production change, deleted data, a message or post to a person,
or publishing content outside this repo.

## Roles

- **Head orchestrator** (the session the user talks to, in the main checkout):
  runs the playbook for the user's request. pstack's "delegate the
  implementation" is an Orca worker (`AGENTS.md` step 3). It may spawn
  `poteto-agent` for reading, research, design sketches and reviews, never for
  product code that lands. It lands PRs; workers never do.
- **Worker** (an agent in an Orca worktree): runs its playbook end to end on
  its own branch, may spawn `poteto-agent` for parts of it, and opens the PR.
  Never merges, never pushes to `dev` or `main`, never touches another worktree.
- A `poteto-agent` inherits the role of the session that spawned it.
- `code-reviewer` is the independent verifier pstack's Shipping playbook asks
  for; `task-monitor` is Babysit's watcher. Their own files set their bar; their
  briefs never carry `worker.md`'s first line.

## Branches, worktrees and PRs

| pstack                                                  | Speely                                                                                                                                  |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Trunk, `main`, "the base branch"                        | `dev` (`origin/dev`), or the stacked parent's branch. `main` moves only by a `dev` → `main` delivery the user asks for.                 |
| A worktree or Cursor cloud agent that owns a PR         | An Orca worktree off `dev` (`AGENTS.md` step 3); at most ten at once, scheduled by touch range (step 2).                              |
| `isolation: "worktree"` for arena, swarm or interrogate | Allowed for scratch candidates: never pushed, never a PR, not counted against the ten Orca slots.                                     |
| PR title `type(scope): subject`                         | `<area>: <subject>` (`ios suite: …`, `staging: …`, `harness: …`).                                                                       |
| Open the PR                                             | After the verify-and-review step passes and `trail check` runs: `gh pr create --base dev`, ready for review.                            |
| `gh pr merge --squash`, `origin pr merge`, `--auto`     | Head orchestrator only: `gh pr merge <number> --merge --delete-branch --match-head-commit <sha>`.                                       |
| Graphite (`gt`), Origin                                 | Not used; `gh` only.                                                                                                                    |
| Force-push                                              | Only your own unit branch, with `--force-with-lease`.                                                                                   |
| Commits                                                 | Only on your own unit branch, staging only the files you changed; never `.claude/settings.json` installer churn or `.trail/` internals. |

## Shipping: the merge gate

A PR lands when Shipping's two conditions hold for its current head:

- **Its checks pass**: CI green (`gh pr checks`), or every failure shown to
  fail the same way on `dev` already.
- **An independent verdict covers it**: `code-reviewer` `VERDICT: PASS` from an
  agent that did not write the code, given the PR diff and the unit's intent.
  It runs the change's tests and specs; green CI alone is not a verdict.
  `interrogate`, arena judges, swarm verifiers and `no-comments` may run first
  and add to it.

A verdict covers the PR's whole patch, not a SHA. After a rebase, compute
`git diff $(git merge-base origin/dev <head>) <head> | git patch-id --stable`
for the reviewed head and for the new head. Equal ids keep the verdict. Any
difference, tests and docs included, gets a fresh review of what changed; this
replaces Shipping step 3's allowance for test, doc and lint-config drift.

A docs-only PR needs no verdict and merges at once: one whose every changed
file is under `docs/` or is a `.trail/learnings/` note. `AGENTS.md`,
anything under `.claude/`, settings, workflows and every other file always need
a verdict.

## Verification surfaces

pstack's "drive the real surface" (`control-ui`, `control-cli`, a cloud agent):

- Vitest (`npx vitest run tests/<layer>/<file>`) and one Playwright spec
  (`npx playwright test tests/e2e/<name>.spec.ts --project=desktop`): anyone.
- `npm run check`, `npm run build`, `npm run test:e2e`, `npm run test:device`
  (under `device-cloud-logs.md`): head orchestrator.
- `infra/scripts/staging.sh` (billable, drives the test phone): head
  orchestrator only, when the user has asked for a staging run, and only that
  subcommand; otherwise report the command.
- Real-model runs, `scripts/device/` harnesses, native builds and emulators,
  `npm run beta:local`: not run by an agent; report the command.

## Babysit and long runs

pstack's `/loop` + `watch-pr` is `/loop` + the `task-monitor` subagent running
`python3 .claude/scripts/worktree-status.py`
(`.claude/rules/watching-long-running-work.md`). `watch-pr`, `bootstrap.ts`,
`worktree-audit.sh`, Bugbot and Cursor Automations are absent: skip those steps
with one line.

## Scope

A side discovery outside a worker's brief (a broken skill, a related bug, a
flaky test, tooling drift) goes to the head orchestrator as a candidate unit,
not into the worker's PR. Harness and skill changes land on the orchestrator's
own harness branch through the same gate.

## Code discovery and learnings

- trail first: `how`, `why`, `recall`, `blast-radius`, `architect` and every
  subagent brief start with `trail ask`, `trail grep`, `trail callers` or
  `trail skeleton`.
- Every subagent brief carries: _"This repo is trail-indexed — use the trail
  CLI (`trail ask --source`, `trail grep`, `trail callers`, `trail skeleton`)
  for code discovery before any grep or file read, and read relevant
  `.trail/learnings/` first."_
- `reflect`, `correct` and `automate-me` save a durable lesson with
  `trail note` (never an edit to an existing learning), or as a skill, rule or
  check change on a harness PR whose description names the change.

## Models

No `/setup-pstack` and nothing in `~/.claude`. pstack's model slugs map to
`Agent` calls; omit `model` where a row says so:

| pstack role or slug                                       | `Agent` call                                                 |
| --------------------------------------------------------- | ------------------------------------------------------------ |
| `claude-opus-5-5-xhigh-fast` (code, prose, judgment)      | `model: "opus"`, `effort: "xhigh"`                           |
| `claude-opus-5-5-high-fast` (mechanical edits, verifiers) | `model: "opus"`, `effort: "high"`                            |
| `claude-fable-5-2-high` (panel seat)                      | `model: "fable"`, `effort: "high"`                           |
| `gemini-*` (panel seat)                                   | Omit `model`; the seat runs on the session model. Say so.    |
| `code-reviewer`, `task-monitor`                           | Use their own files' `model`; pstack does not override them. |

## Paths

- Skills: `.claude/skills/<name>/SKILL.md`; agents: `.claude/agents/`. No
  `pstack:` prefix: `/poteto-mode`, `/how`, `subagent_type: "poteto-agent"`.
- Read `references/claude-code.md` for the Cursor → Claude Code names.
- Scratch files, resume notes and decision logs: the session scratchpad, or
  `reports/` when they must outlive it; never `/tmp`, never tracked.
- `docs/guide/` is not vendored: link
  `https://github.com/cursor/plugins/tree/<pinned commit>/pstack/docs/guide`
  with the commit from `docs/process/pstack.md`.
- Left out: `statechart`, `create-formal-verification-skill`,
  `maintain-formal-verification-skill`, `setup-pstack`, `make-bot-ui`,
  `poteto-mode/scripts/`, `show-me-your-work/scripts/`. A step that needs one
  is skipped with one line.
