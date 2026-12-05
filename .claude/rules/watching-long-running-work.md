# Watching long-running work

This is pstack's Babysit and Shipping watch in this repo (`watch-pr` is not
vendored).

Worker worktrees, PR CI and anything else that outlives the turn are watched
with `/loop` + the `task-monitor` subagent. Arm the loop in the same turn you
start the work, say the interval, and say what will make you stop it.

```
/loop <interval> Launch the task-monitor subagent to check: <target 1>; <target 2>.
Signals I care about: <metric / condition>. One line each. Relay only its output;
if it returns ALL NO CHANGE, stay silent. Always relay failures. Carry the
trailing `state:` line into the next tick.
```

For the Orca worktrees the target is `python3 .claude/scripts/worktree-status.py`
(one line per worker: agent state, commits, PR, CI; one per open PR without a
worktree; the worktree count; the shared runner's CI queue, with runs to
cancel). Each tick runs that script, not commands re-derived per tick; when a
check needs more, change the script.

Per tick the main session names the targets and signals, dispatches
`task-monitor`, relays its output (failures and changes always; routine lines
only when something changed) and carries `state:` forward. Reading logs inline
defeats the point. Then it acts on what the tick reported, in the same turn, as
`AGENTS.md` directs: review a PR that opened, message a blocked worker, and
merge only once the `AGENTS.md` review gate holds — a green CI line alone is
not that gate.

- **Interval**: when the answer could differ — 3–5m while workers are starting
  or a PR is about to land, 15m once steady. Not below ~2m. Stagger concurrent
  loops (`:07/:37`, `:13/:43`).
- **Failure signatures, not just progress**: an agent that exited, failed, is
  blocked or waits on input; a failing CI check, or one pending past the
  longest job timeout; a detached or unreadable worktree; no change in a
  target's stable fields for 3 ticks (an open PR with CI still pending is
  covered by the stuck-CI check instead); a CI run that validates nothing a
  PR still needs (merged code, a merged or closed PR, a superseded push) —
  cancel it; jobs queued with the runner idle; worktrees above the limit.
- **Read-only**: the loop and the monitor never kill, stop, restart or resubmit
  anything; they report and the main session decides.
- **Lifetime**: the loop dies with the session — say so if the work may outlive
  it. Stop the loop in the same turn every target reaches a terminal state
  (merged or closed, worktree removed).
