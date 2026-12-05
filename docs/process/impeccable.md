---
description: "Impeccable (Paul Bakaus's design skill: /impeccable audit, critique, polish, layout and the rest, plus its deterministic UI anti-pattern detector) vendored into .claude/: what was adopted or left out and why, how the detector runs here without the upstream engine, the bindings and the user's design rules it serves, and how to update it."
---

# Impeccable

Impeccable is a design skill for coding agents: a `/impeccable` router with
commands that audit, critique and refine a frontend (`audit`, `critique`,
`polish`, `layout`, `typeset`, `colorize`, `distill`, `clarify`, `adapt`,
`harden`, `onboard`, `animate`, `quieter`, `bolder`, `delight`, `overdrive`,
`shape`, `document`, `extract`), and a deterministic detector for UI
anti-patterns. The user chose it on 2026-12-05 to audit and revise Speely's
whole design system.

## Source

| What          | Value                                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------- |
| Upstream      | `https://github.com/pbakaus/impeccable`                                                         |
| Pinned commit | `fd00b34ef636a3b69b82e500b18370664dc9274e` (skill `4.13.1`, engine `0.1.35`)                    |
| Licence       | Apache-2.0, kept at `.claude/skills/impeccable/LICENSE`, with upstream's `NOTICE.md` beside it  |
| Import commit | The first commit of this adoption, `harness: import Impeccable skill and agents verbatim …`     |
| Detector      | `crates/live/assets/detect-antipatterns-browser.js`, sha256 `39cbd06e…625b`, kept byte-for-byte |

The vendored text is upstream's Claude Code build, the copy upstream keeps
in its own `.claude/skills/impeccable` and `.claude/agents`, minus what is
left out below. Nothing was installed: no npm package, nothing in `~/.claude` or
`~/.impeccable`.

## How it fits the harness

- `.claude/skills/impeccable/reference/speely.md` binds the skill to this repo,
  as `poteto-mode/references/speely.md` does for pstack: the user and the
  repo's invariants rank above Impeccable, and each binding replaces the step
  it maps. `SKILL.md` and the references whose steps clash carry a one-line
  **In this repo:** pointer to it.
- `PRODUCT.md` and `DESIGN.md` at the repo root are the files Impeccable reads
  for product truth and the visual system. Both were written from the
  repository instead of through Impeccable's `init` interview, because no agent
  here asks the user questions (`AskUserQuestion` is denied). Lines neither the
  code nor the user confirms are marked (inferred).
- `.claude/rules/design.md` holds the user's two design rules of 2026-12-05
  (visuals over sentences; only the dashboard scrolls, with the new login
  layout). `PRODUCT.md` and `DESIGN.md` quote them, and `DESIGN.md` names
  where today's screens still break them.
- Commands that edit code run inside the normal worker loop
  (`code-generation-loop.md`, `code-reviewer` until PASS, the merge gate).
  `audit`, `critique` and `shape` are read-only.
- The skill stays model-invocable, so a worker briefed to run
  `/impeccable audit` can load it with the Skill tool, and the context router
  may suggest it for design prompts. Its two agents carry
  `disable-model-invocation: true`, which only keeps the router from naming
  them as owners of a prompt; Impeccable's own flows spawn them.

## The detector

Upstream's `impeccable detect` is a native binary (Rust, engine `0.1.35`) that
the skill's launcher downloads from GitHub releases on first use, or that
npm's `@impeccable/cli-<os>-<arch>` packages carry. It was not added: it is a
downloaded executable outside the repo's review, and by default it checks for
updates and sends usage pings to `impeccable.style`.

The same rule core also ships as an in-page bundle: the rules compiled to
WebAssembly, embedded in one generated JavaScript file that the engine's live
mode injects into pages. That bundle is vendored at
`.claude/skills/impeccable/detector/` and run with the repo's existing
Playwright:

```bash
npm run design:detect -- http://127.0.0.1:<port>/ [more urls] [--viewport 390x844]... [--json] [--storage-state <file>]
```

- It opens each page in Chromium at each viewport (phone 390x844 and desktop
  1440x900 unless `--viewport` is given), injects the bundle, and prints the
  findings of `impeccableDetectAsync()`. Exit 0 means no findings, 2 counted
  findings (advisory notes never count), 1 a page could not be scanned (an
  error status counts) or the arguments were wrong, as upstream's CLI exits.
- It accepts only loopback pages and refuses the live beta's port 4183.
  Chromium runs behind a proxy that nothing answers, with only `localhost`,
  `127.0.0.1` and `[::1]` bypassing it, so no request leaves this machine
  during a scan: redirect hops, fetches and WebSockets included. Checked with
  a page that redirects, fetches, loads an image and opens a socket to a
  non-loopback host name: none reached the server behind it. The bundle
  itself requested nothing beyond the page.
- Run it against throwaway servers (`reference/speely.md`, Running the app
  for a look). For signed-in screens, pass a Playwright `storageState` of a
  synthetic account with `--storage-state`.
- It covers the rendered-page rules (contrast, tiny text, skipped headings,
  palette and layout tells). Upstream's source-file scan of JSX, TSX and CSS
  exists only in the engine and does not run here.
- On the current login page it reports one finding, `cream-palette`, on the
  cream background. Cream with dark green is the user's pinned brand, so that
  finding is read as waived.

The bundle is 3.6 MB, most of it the base64 WebAssembly module: its code can
be reviewed only as upstream's Rust source at the pinned commit. It runs only
inside Playwright's Chromium page. The formatter skips its folder
(`scripts/review/format-targets.ts`) and `.gitattributes` marks it
`-diff linguist-generated`, so diffs and PR views stay readable.

## Left out

| Upstream piece                                                                   | Why                                                                                                                   |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `skill/scripts/impeccable`, `impeccable.cmd`, `engine-checksums.txt`, `VERSION`  | The launcher downloads the engine from GitHub when none is cached; the engine pings telemetry and checks for updates. |
| `live-browser*.js`, `modern-screenshot.umd.js`, `command-metadata.json`, `data/` | Live mode and font search, served or read by the engine.                                                              |
| References `live`, `live-setup`, `generate`, `hooks`, `doctor`, `foundations`    | Commands that are the engine (live variants, the edit hook, artifact drift, a roadmap that queries npm and the site). |
| References `visualize`, `component-review`, `region-map`, `new-work-comp`        | The comp-led build: image generation (an external API) and engine comp measurement. Builds here are code-led.         |
| Agents `asset-producer`, `manual-edit-applier`, `motion-reviewer` (and degraded) | Raster plates from image generation, live-mode edits, and reviews of engine motion captures.                          |
| The design hook (`plugin/hooks/hooks.json`, upstream `.claude/settings.json`)    | It runs the engine on SessionStart, every Edit/Write and Stop.                                                        |
| Plugin manifests, other harnesses' builds, the extension, `crates/`, site, tests | Packaging and engine source, not needed to run the skill here.                                                        |

## Updating to a newer upstream commit

The import commit is upstream's text unmodified, so an update is a three-way
merge of upstream's diff onto the bound files:

1. Clone upstream into the session scratchpad and diff the pinned commit to the
   new one over the vendored paths:
   `git -C <clone> diff <pinned> <new> -- .claude/skills/impeccable .claude/agents/impeccable-documenter.md .claude/agents/impeccable-finish-reviewer.md`.
2. Drop hunks for the left-out pieces and apply the rest with `git apply -3`
   on a branch off `dev`. Resolve conflicts in favour of the **In this repo:**
   lines and `reference/speely.md`.
3. Copy `crates/live/assets/detect-antipatterns-browser.js` over the vendored
   bundle and record its new sha256 above.
4. Read new upstream text for fresh clashes: new engine verbs, questions,
   uploads, network use, hooks. Map each in `reference/speely.md`.
5. Update the pinned commit above, check it loads (below), and land it as a
   harness PR through the merge gate.

## Checking it loads

- **The skill:** the Skill tool loads `impeccable`, and `/impeccable` shows
  its command menu (`reference/routing.md`).
- **The agents:** in a fresh session, `impeccable-documenter` and
  `impeccable-finish-reviewer` are among the Agent tool's types.
- **The detector:** `npx vitest run tests/tooling/impeccable-detector.test.ts`,
  then `npm run design:detect -- <a local page>`.
