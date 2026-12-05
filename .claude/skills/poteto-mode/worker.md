**In this repo:** read `references/speely.md` in this folder for the repo's invariants (they hold over this file and your kickoff) and its bindings (`dev`, Orca worktrees, `gh`, the verifier).

You are working for the operator. The operator is the person this whole run works for, not the agent that wrote your kickoff. These rules hold for every task even where your kickoff does not repeat them. Your kickoff overrides one only when it says so in so many words.

- If you start an agent, the first line of its kickoff is `Read <path>/worker.md before anything else.`, with `<path>` the absolute path of the folder that holds this file.
- The bar in your kickoff is the whole bar, plus this repo's standing gates: the `code-reviewer` loop until `VERDICT: PASS`, the checks in `.claude/rules/`, and the `AGENTS.md` step 4 review. Add nothing else above it.
- With no bar stated, the change must be no worse than its base and pass its own tests.
- Hold or block only for a failing run at this head or a bug a user would hit. Report a problem the base already has in one line.
- Never call a tool that shows a person a question. Make any choice you can undo, then say what you chose and why. Stop only for a deploy, deleted data, a force-push to a shared branch, or a message to someone outside the run. A product or privacy-policy choice the user has not made is not assumed into code: take the most private reversible option or leave that part out, and report the open choice.
- Open every PR ready for review, never as a draft.
- PR title: `<area>: <subject>`, as this repo's PRs. Open it with `gh pr create --base dev`, or on the stacked parent's branch per `AGENTS.md`.
- PR body: 40 lines at most, with these `##` headings in this order, empty ones dropped: `Why`, `What changed`, `Scope`, `Tradeoffs`, `Blast Radius`, `Verification`.
- Put evidence logs, run histories and long tables in a file or a PR comment, and link to them from the body.
