# Code generation loop

You write the code; a fresh reviewer decides when it is done.

```
implement → code-reviewer → fix what it confirms → re-review → … → VERDICT: PASS → commit
```

`VERDICT: PASS` from the `code-reviewer` agent (`.claude/agents/code-reviewer.md`)
is the only clean exit. Your own read of the diff is not one, and neither is
handing findings to the user to adjudicate.

## Decide before you implement

Commit to loop-or-skip **before writing a line, and say which**. Decided
afterwards it is always a skip: by then the reviewer feels like overhead and you
are the worst available judge of your own fresh diff.

Skip only for: config-value edits (a port, a timeout, a model path, a limit
constant); single-line fixes correct on sight; non-code edits (`docs/`, rules,
memory, trail learnings, report pages); throwaway exploration in the scratchpad.
Everything else runs — new modules, functions, React components, zod schemas,
Fastify routes, `Store` methods, native bridge code (Java/Swift), bug fixes, any
refactor crossing files, and anything whose being wrong is expensive to find
later (ledger amounts, ownership/permission checks, deletion, backup, encryption,
model-output validation). In doubt, run it; a wasted reviewer costs seconds.

Having committed, you cannot quietly downgrade because the change came out
smaller or the answer is wanted sooner. Changing your mind is allowed out loud,
with the reason.

## The loop

1. **Implement.** Read the surrounding code and match it — naming, error handling,
   idiom. Extend what exists over adding a parallel path.
   Follow `.claude/rules/coding-style.md` and `.claude/rules/code-exploration.md`;
   `AGENTS.md` wins on conflict.
2. **Static-check it yourself** before spending a reviewer — see *Verification*. A
   failing check is something to fix now, not a finding to report.
3. **Review.** Launch `code-reviewer` with the diff (or the commit range / file
   list to diff), what the change was meant to accomplish, and the constraints it
   had to respect. One reviewer per round, regardless of how the implementation
   felt. Brief any delegated implementer or reviewer at intent altitude — why,
   what done means, constraints, the acceptance signal — never names, signatures
   or line edits, except user-specified details passed verbatim.
4. **Fix what it confirms.** You still judge severity — but a finding you reject
   gets argued to the next reviewer, not silently dropped.
5. **Re-review until `PASS`.** There is no round limit.
6. **Commit** per `AGENTS.md`: inspect the staged diff, run `trail check`, use a
   focused message. Push only your own branch and open a PR to `dev`; never
   push to `dev` or `main`.

The one thing that comes back to the user is a deadlock: a finding you rejected
and argued to the next reviewer, which it still upholds. State what it keeps
flagging, why you disagree, what you need. Not a routine handoff.

## What is not a pass

- A round that returned findings you chose not to fix.
- A reviewer never launched because the diff was small, you had already read it
  twice, `tsc` was green, or it followed an existing pattern. None of those test
  logic; the last one propagates the pattern's bugs.
- "I'll review everything at the end" on a multi-part change. That end does not
  arrive, and one giant diff reviews worse than three small ones — loop per
  independent change as it lands (and commit per change, per `AGENTS.md`).

Until a round returns `PASS`, the work is not *done*, *complete*, *working*, or
*ready*. Do not use those words — in replies, commit messages, or `docs/`.

## Verification

- **Tests are part of the change.** This project keeps its tests in the repo:
  Vitest unit/integration in `tests/<layer>/*.test.ts` — `client/`, `server/`,
  `domain/`, `tooling/`, by the layer the test imports (shared logic, `Store`, Fastify
  routes via `createApp`, client modules) and Playwright in
  `tests/e2e/*.spec.ts` (desktop and mobile projects); migrations in
  `tests/db/`. A behaviour change or bug
  fix lands with a test that fails without it and passes with it:
  - Extend the existing file for that module before creating a new one, and
    match its style (helpers like `submitRegistration`, in-memory `Store`,
    synthetic accounts and amounts).
  - Test behaviour at the boundary a user or caller sees — exact won sums,
    ownership refusals, retries and duplicates, Korean UI text — not private
    implementation details.
  - Synthetic data only — never private card samples, real model files,
    network, the live beta, or timing the test does not control.
  - No test for pure relocations, config-value edits or docs.
  - Prefer a Vitest test; add a Playwright spec only when the behaviour lives in
    the UI flow, and keep it runnable in both projects.
  - Device harnesses (`scripts/device/`) and model evals (`experiments/`) are not
    tests — add one only when asked.
- **The session scratchpad is fair game.** Write and run whatever throwaway
  scripts exercise the change on small synthetic input
  (`npx tsx <scratchpad>/check.ts`, importing the real module by absolute path).
  Never copy one into the tree. Synthetic data only — never private card samples.
- **Cheap and expected:**
  - `npx tsc --noEmit` — the whole project typechecks in about a second; run it
    after every TypeScript change.
  - The Vitest files that cover what you touched, including the ones you added
    or changed: `npx vitest run tests/<layer>/<name>.test.ts`. Find them with
    `trail grep "<module path>"` over `tests/`. Confirm a new test fails
    without the fix (revert the fix locally, run, restore) before you count it.
  - A new or changed Playwright spec, alone:
    `npx playwright test tests/e2e/<name>.spec.ts --project=desktop` — it starts
    its own API and Vite servers on test ports; never the whole suite.
  - `npm run lint` and `npm run check:architecture` — both run on every PR in
    CI (`.github/workflows/check.yml`). Each fails on violations beyond its
    baseline in `scripts/review/`, and on a baseline that is higher than the
    code now needs: fix new violations, never add them to the baseline; after
    removing old ones, lower it with `-- --update-baseline` in the same commit.
    A pure file move carries its entries: rename the path key in both baseline
    files by hand in the move's commit, counts unchanged.
  - `npm run format:check` — the CI `format` job; it checks every TS/JS,
    Python and Swift file in the repo. Run `npm run format` after editing.
  - `npm test` — the full Vitest suite; run it when a change touches shared
    code, many modules, or file locations.
  - `trail callers <symbol>` on what you changed, and read the callers.
- **Run nothing long** — say so and let the user start it. The one exception: the
  head orchestrator may run `npm run check` / `npm run build` and `npm run test:e2e`
  itself to verify a PR (`AGENTS.md`); workers never do. Everything else below stays
  user-started, and `npm run test:device` stays under the live-beta bullet:
  - `npm run check` / `npm run build` (asset preparation + Vite build)
  - `npm run test:e2e` (the whole browser suite)
  - `SPEELY_REAL_MODEL=1` / `SPEELY_REAL_JEV=1` Playwright runs, the Jev evals
    under `experiments/`, and the device harnesses in `scripts/device/`
  - Gradle / `xcodebuild` builds, emulator or simulator runs, `npm run beta:local`
- **Never touch the user's live beta**: the S24 install, the port-4183 server, its
  ledger (`.cache/physical-beta.sqlite`) or its preview drafts. Verification uses
  temporary databases and ports. The one sanctioned path onto the S24 is
  `npm run test:device`: it points the installed app at a temporary server,
  imports the user's real statements from `.orca/drops/` (git-ignored; the only
  card-usage test data it accepts, never sent to Jev) under a synthetic account,
  then restores the 4183 mapping and erases its ledger. It signs the phone out of
  the user's account; say so after running it.
- **Watch production Cloud Logging for every real-device run** — `npm run test:device`,
  the opt-in device specs, or driving the phone by hand. For the run's whole window,
  watch the load balancer's requests and the server's records (`gcloud logging read`):
  any request whose user agent names the test phone's model, any 5xx, and any
  `log.rejected` or `error` event. A device run is meant to reach no production
  server, so a phone request there means the app is pointed at production: stop the
  run. Report the outcome with the run's results ("0 phone requests reached
  production", or what did).
- **Never claim something passed without running it.** A scratchpad check is
  evidence, not a green suite. Unverified is a fine answer; a false "verified" is
  not. This matches the project's practice in `docs/`: state the exact scope of
  what ran, and what it does not prove.

## Scope

- Stay inside what was asked. An unrelated bug gets mentioned, not fixed.
- Ambiguity that changes the implementation: take the reading a careful colleague
  would take, state the assumption, keep going. Product or privacy-policy choices
  the user has not made (e.g. data retention) are not yours to assume — ask.
- No new dependency, config file, or abstraction layer unless the task needs it.

## What to report

One **`Review:` line, always** — the flag, not a digest:

- `Review: PASS after N round(s)`
- `Review: skipped — <which skip case>`
- `Review: NO PASS — <the contested finding>`

Never paste the reviewer's report, list fixes round by round, or ask the user to
weigh in on something you already resolved. Then: what now works that did not
before, the files touched, the commit, what you verified and how, and what still
needs a real run — with the command.
