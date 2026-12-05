---
description: "Orca worktree lifecycle for worker units: at most ten slots, a slot held from worktree create until the PR merges or closes (never freed at review PASS), states from brief to cleanup, pause/resume via wip branch, CI-queue hygiene, failure signals."
---

# Orca worktree lifecycle

How one unit of work moves from a brief to a merged change, and when it holds
one of the ten worker slots. The roles and the review gate are defined in
`AGENTS.md`; the watch loop in `.claude/rules/watching-long-running-work.md`.
This page explains how they fit together.

## The slot rule

The Mac runs at most **ten units at once**. A unit takes its slot when its
worktree is created and gives it back **only when its PR has merged into
`dev`** (or been closed), not when the code is written, the PR is open or the
review passed.

The slot also covers the time between review and merge, on purpose. Every push
to an open PR runs the full CI workflow, ten jobs, on GitHub-hosted runners, and
GitHub runs only so many jobs of one repository at once, so open PRs share a
queue. Every merge also asks the other open PRs to rebase, which costs each one
another CI run and, when its patch changes, another review. If a slot came back
at review PASS, new units would keep opening PRs faster than CI and review merge
them. Counting the slot until merge keeps at most ten PRs ahead of CI.

Every worktree beside the main checkout counts toward the ten, including any
the orchestrator opens for its own harness changes. Prefer a throwaway clone in
the session scratchpad for those.

## States

```
queued ─▶ spawned ─▶ working ─▶ PR open ─▶ review PASS ─▶ CI green ─▶ merged ─▶ cleaned
                        │           ▲    ◀─ findings ─┘                          (slot free)
                        ▼           │
                      paused ───────┘  (resumed from its pushed branch)
```

| State               | What is true                                                                                   | Who acts                                                  | Holds a slot |
| ------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------ |
| **queued**          | A brief exists; no worktree                                                                    | Orchestrator orders the queue                             | no           |
| **spawned**         | `orca worktree create` made the worktree from `dev` (or a parent branch) and started the agent | —                                                         | yes          |
| **working**         | The worker implements, commits per change, and runs its own `code-reviewer` rounds to PASS     | Worker                                                    | yes          |
| **PR open**         | The worker pushed and opened a PR to `dev`; CI is queued                                       | Orchestrator reviews `gh pr diff`                         | yes          |
| **review findings** | The orchestrator's reviewer returned FAIL; findings go back to the worker                      | Worker fixes, pushes once per round                       | yes          |
| **review PASS**     | The reviewer passed the PR's current head commit                                               | Orchestrator starts a merge watcher pinned to that commit | yes          |
| **CI green**        | Every check passed on the reviewed commit                                                      | Watcher merges                                            | yes          |
| **merged**          | The `AGENTS.md` step 5 merge landed it on `dev`                                                | Orchestrator cleans up                                    | yes          |
| **cleaned**         | Worktree removed, branch deleted, other workers told to rebase                                 | —                                                         | **no**       |
| **paused**          | Work saved as a `wip:` commit on the pushed branch; worktree removed                           | Orchestrator resumes later                                | no           |

## Each step

1. **Spawn** only when fewer than ten units hold slots (`git worktree list`
   shows the main checkout plus at most nine others).
   `orca worktree create --repo path:<repo> --name <unit> --base-branch dev --no-parent --agent claude --prompt "<brief>" --json`.
   A unit that overlaps an open PR waits for it, or stacks on its branch
   (`AGENTS.md`, Schedule).
2. **Work.** The worker follows `.claude/rules/`. It pushes only when a review
   round is done. Each push queues the full CI workflow on GitHub-hosted runners.
3. **Review.** The orchestrator runs `code-reviewer` on the PR and sends findings
   back (`orca terminal send`). Each round ends in PASS or more findings. A new
   push after PASS needs another review of that commit.
4. **Merge.** A watcher pinned to the reviewed commit waits for green CI. If the
   head moves, the watcher stops and the PR is reviewed again. On green it runs
   the merge command in `AGENTS.md` step 5.
5. **Clean up, after the merge:**
   - `git -C <worktree> checkout -- .claude/settings.json`, which drops the trail
     installer's local hook reorder;
   - `orca worktree rm --worktree name:<unit>`, or `git worktree remove` if Orca
     leaves the directory behind;
   - delete the branch if `--delete-branch` did not;
   - fast-forward the main checkout to `origin/dev`;
   - tell the remaining workers to rebase onto `origin/dev`. Baselines are then
     regenerated with `-- --update-baseline`, never hand-merged.

   Only now is the slot free. The next queued unit spawns from here.

6. **After an `infra/` merge**, the orchestrator runs `terraform plan` and applies
   only what the PR intended.

## Pausing and resuming

To give a slot back early, pause the unit:

1. Commit everything as `wip: <why>`.
2. Push the branch. A branch with no PR runs no CI.
3. Remove the worktree.

To resume, create the worktree again from the pushed branch
(`--base-branch lshwan/<unit>`), with the original brief and a note on where it
stopped.

## CI hygiene while units wait

The monitor (`.claude/scripts/worktree-status.py`, every cron tick) reports:

- the job that holds the runner, and how many jobs are queued;
- each run that checks nothing a PR still needs: a push of code that has
  already merged, a run for a merged or closed PR, or a run for a commit a
  newer push replaced. The orchestrator cancels these with `gh run cancel <id>`;
- open PRs whose worktree is already gone;
- the worktree count against the limit.

## Failure states

| Signal                                                             | Meaning                                              | Response                                                                                             |
| ------------------------------------------------------------------ | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Agent `exited` / `failed` / `blocked` / `waiting`                  | The worker stopped or needs input                    | Read its terminal; answer questions the repo can settle; take product or privacy choices to the user |
| No change for 3 ticks                                              | The worker is idle or stuck                          | Read its terminal; nudge it, or pause it                                                             |
| CI `fail` on the reviewed commit                                   | A real failure, or one that predates the PR on `dev` | Send it to the worker, or show it predates the PR                                                    |
| A job running past 60 minutes                                      | The job is stuck                                     | Read its log; cancel and re-run it, or send the failure to the worker                                |
| Head moved after PASS                                              | New commits since the review                         | Review again before merging                                                                          |
| Detached HEAD in a worktree                                        | A rebase is in progress or was abandoned             | Ask the worker to finish or abort it                                                                 |
