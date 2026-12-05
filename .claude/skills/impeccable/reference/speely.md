# Impeccable in Speely

Impeccable is this repo's design skill (`docs/process/impeccable.md` says what
was vendored and why). This file binds its steps to the repo. Order of
authority, highest first:

1. The user's direct instructions, including their design rules in
   `.claude/rules/design.md`, recorded as product truth in `PRODUCT.md` and
   `DESIGN.md` at the repo root.
2. The repo's invariants in `.claude/skills/poteto-mode/references/speely.md`:
   coding style with the logging and privacy rules, trail first, the live beta,
   who runs what, the process limits and the merge gate.
3. Impeccable: `SKILL.md`, its references and its agents.
4. The bindings below. A binding replaces the step it maps, in substance as
   well as in tool or path. When it changes the outcome, say so in one line:
   `Speely: <Impeccable step> → <what you did>`.

## No engine

Impeccable's steps call `.claude/skills/impeccable/scripts/impeccable <verb>`, a
launcher for a native binary it downloads from GitHub on first use; the binary
checks for updates and sends usage pings by default. Neither is in this repo.
Never install or run it: no `npx impeccable`, no `impeccable install`,
`update`, `login` or `telemetry`, nothing in `~/.impeccable`. Each verb maps to:

| Upstream                                 | In this repo                                                                                                                                                                                                                                                                        |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context` (Setup step 1)                 | Read `PRODUCT.md` and `DESIGN.md` at the repo root yourself: SKILL.md's "Launcher unavailable" path, without its announcement. The platform is `web` (a React app in a Capacitor shell), so the native references stay unloaded.                                                    |
| `detect <url>` (rendered page)           | `npm run design:detect -- <url>... [--viewport <W>x<H>]... [--json]`: the same rule core, vendored as an in-page bundle and run in Playwright's Chromium. Phone 390x844 and desktop 1440x900 by default. Exit 0 clean, 2 findings, 1 not scanned.                                   |
| `detect <files>` (source scan)           | Not available: the JSX/TSX/CSS pattern rules exist only in the engine. Scan the rendered pages and say the source scan did not run.                                                                                                                                                 |
| `shot`, `first-viewport`                 | Playwright screenshots (the Playwright browser tools, or a script in the session scratchpad) at 390x844 and 1440x900, plus 1024x768 for tablet landscape when a layout changes with width.                                                                                          |
| `audit-storage`, `critique-storage`      | Write the report to `reports/impeccable/<command>-<YYYY-MM-DD>-<target>.md` (git-ignored). Nothing is uploaded; there is no `Saved to Impeccable` line.                                                                                                                             |
| `motion-capture` and the motion reviewer | Not available. Check motion in Playwright with and without `reducedMotion: 'reduce'`, and say what stayed untested.                                                                                                                                                                 |
| Every other verb                         | Not available (`live*`, `generate`, `hooks`, `pin`, `doctor`, `foundations`, `signals`, `font-fetch`, `generate-image`, `embed-prompt`, `comp-spec`, `comp-diff`, `build-phase`, `component-review`, `concept-seed`, `serve-question`, `surface-brief`). Skip the step in one line. |

There is no image generation, so every build is code-led: new-work's comp-led
path, decision comps and asset plates do not run. The design hook is not
installed. A new web font is a third-party request from the app, so it is the
user's choice: report it, never download one.

`cream-palette` fires on the app's cream background. Cream with dark green is
the user's pinned brand (`PRODUCT.md`), so read that finding as waived, as
SKILL.md's "The brief wins" says; every other finding is evidence to verify.

## Running the app for a look

Never the live beta (port 4183, its ledger and preview drafts), production or
staging. Start throwaway servers on free loopback ports, the way
`playwright.config.ts` does, with a database in the session scratchpad:

- API: `PORT=<api port> SPEELY_DB=<scratchpad>/design.sqlite SPEELY_ORIGINS=http://127.0.0.1:<web port> npx tsx server/index.ts`
- Web: `SPEELY_API_PROXY=http://127.0.0.1:<api port> npx vite --host 127.0.0.1 --port <web port> --strictPort`

Signed-in screens need a synthetic account created through the UI (never real
card text or statements); save its session with Playwright's `storageState`
to the scratchpad and pass it as `--storage-state <file>`. Stop both servers
when done.

## Questions

None: `AskUserQuestion` is denied. Every step that asks (init's interview,
document's qualitative language, critique's Ask the User, distill, extract,
quieter and overdrive's questions, "ask once if two commands fit", a decision
page) becomes: state your reading, take the most reversible option, and list
it in the report. Critique ends with `Questions skipped: delegated run`.
Choices the user has not made stay open, reported, not assumed: factual claims,
anything a privacy or legal disclosure says, consent wording, a new
third-party request (fonts, images, scripts), removing a feature, and a
replacement visual world beyond what `PRODUCT.md` and `DESIGN.md` pin.

## Init and document

`PRODUCT.md` exists; do not run `init` or rewrite it from an interview. Edit a
fact in it only when the user changed that fact. `document` refreshes
`DESIGN.md` from the code and labels inferred qualitative lines; it writes no
`.impeccable/design.json` sidecar (only the engine's live panel reads it).

## Editing code

Commands that change code (`polish`, `layout`, `typeset`, `colorize`,
`distill`, `clarify`, `adapt`, `harden`, `onboard`, `animate`, `bolder`,
`quieter`, `delight`, `overdrive`, `extract`, new-work builds) are product code:

- They run in an Orca worker under `.claude/rules/code-generation-loop.md`:
  `code-reviewer` until `VERDICT: PASS`, tests for the behaviour (a Playwright
  spec when it lives in the UI flow, such as a page that must not scroll),
  then the PR gate. The head orchestrator runs `audit`, `critique` and `shape`
  (read-only) itself or through `poteto-agent`, and delegates the edits.
- UI copy stays Korean; identifiers, comments and logs stay English
  (`.claude/rules/coding-style.md`).
- A disclosure the code requires keeps its full meaning. The user's rule
  shortens it to a short line with the details one tap away (a link or an
  expander), never removed or reworded in substance. Consent versions such as
  `AUTO_READ_DISCLOSURE` change only with the user's go.
- Scratch captures, screenshots and reports go to the session scratchpad or
  `reports/impeccable/`, never into tracked paths or `.impeccable/`.
