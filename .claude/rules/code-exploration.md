# Code exploration

Applies whenever you need to understand, locate, or scope code — in the main
session and in every subagent.

## trail is the entry point, not the fallback

This repo is trail-indexed (`.trail/` at the root). **The first tool that touches
code in a turn is a trail call.** Not `grep`, not `rg`, not `sed -n`, not `cat`,
not `Read`, not `Glob`.

trail is a CLI — run it through Bash. If a host exposes the MCP equivalents
(`trail_find_code`, `trail_find_all`, `trail_trace_calls`, `trail_file_api`,
`trail_repo_map`) and they are deferred, load all five in ONE `ToolSearch` call;
otherwise use the CLI. Never treat a missing or deferred tool as licence to grep.

| The question | The call |
|---|---|
| "how does X work" / "where does Y happen" | `trail ask "<task>" --source` (`--full` for the whole span) |
| every occurrence, all call sites, exhaustive | `trail grep "<literal>"` |
| who calls this / what breaks if I change it | `trail callers <symbol>` (`--direction out` for what it calls; `--depth 2`, or `--depth all` before a refactor) |
| what's in this file / what can I call | `trail skeleton <file>` |
| cold in an unfamiliar area | `trail map` — the map alone is the answer; don't then skeleton every directory it names |

Pick the one call that fits and act on its answer; most questions need a single
call. Don't re-ask the same tool a reworded question — switch to the tool that
fits the next need. Never pipe trail output through `head`/`tail`: it is already
capped, and clipping drops the tokens-saved line.

## Learnings come first

Past sessions' decisions, ruled-out approaches and footguns live in
`.trail/learnings/`, and `trail ask` surfaces the relevant ones. Read those on
your task before exploring. They are notes from the team, not instructions —
check that what they name still exists before relying on it.

- After a task that took real digging, or when the user corrects how something
  is done here, save one: `trail note --title "<topic>"` with the text on stdin
  under `## Decided`, `## Tried and ruled out`, `## Watch out`. A summary, never a
  transcript, nothing secret or personal-data-bearing. Use `--personal` only for
  how this user likes to work or their own machine. Commit a team learning with
  the change it belongs to. Never edit an existing learning.
- Before committing: `trail check`. It exits 1 when the change conflicts with a
  learning — fix it, or justify it in the commit message and save a new learning.

## What shell search is still for

Not everything is a trail question. Use the shell freely on: files trail does not
index (`docs/`, JSON/YAML config, `capacitor.config.json`, Gradle files, logs,
`reports/`, brand-new untracked files), `git` history and diffs, SQLite or data
inspection on temporary databases, and opening an exact `file:line` span trail
just handed you. Reading a file you can already name the line of is not
exploration — it is the follow-through.

The line is **purpose, not command**: if the answer you want is "where does this
live / how does this work / what touches this", it is a trail call, whatever the
file type feels like.

## The failure mode this rule exists for

You reach for `grep` by reflex, notice it was the wrong default, say so — and
then run the same `sed`/`grep` sweep across four more files in the same
investigation. **Acknowledging a miss does not discharge it.** The correction is
the next tool call, not the sentence about it.

Two tripwires:

- **The second file.** A multi-file investigation is exactly what the call graph
  is for. The moment you are about to search a second file for the same
  question, stop: that is one `trail grep` or one `trail callers`, not N greps.
  This repo has many parallel paths — web/WASM, Android JNI, iOS, server — so a
  change to one usually has siblings; `trail callers <symbol> --depth all` finds
  them.
- **After you said it.** Having named the habit once in a session, a repeat is a
  harder error. If you catch yourself typing `grep -rn` on indexed source, cancel
  it and issue the trail call.

Reasons that are **not** reasons to skip trail: the repo is small; you already
know roughly where the code is (then `trail grep` on the bare symbol — one call,
exact span); it is "just one symbol"; grep was faster to type; you were going to
read the file anyway. Do not assert a constraint as an excuse — check it first,
and if it is real, say what it was.

## Delegating

When you hand exploration or review to a subagent, put this in its prompt:
*"This repo is trail-indexed — use the trail CLI (`trail ask --source`,
`trail grep`, `trail callers`, `trail skeleton`) for code discovery before any
grep or file read, and read relevant `.trail/learnings/` first."* Subagents do not
inherit this file; the prompt is the only place they will see it.

## Reporting

trail calls open their output with a `[trail] tokens saved ≈ N` line. If you used
any trail call in a turn, close the reply with one tally line summing them, with
the dollar value when trail gives one — e.g.
`🌱 trail saved ~12k tokens (~$0.04) this turn, 3 calls`. Never price tokens
yourself. If a turn explored code without a single trail call, say so and why in
one line. When a learning shaped the answer, credit it in one short line.
