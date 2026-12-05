---
title: Impeccable is vendored without its engine; its detector runs from the in-page bundle under Playwright
author: Shlee472
date: 2026-12-05
branch: lshwan/harness-impeccable
id: l-0dac602b
scope: repo
status: active
src: agent
touches:
  - ".claude/skills/impeccable/reference/speely.md"
  - scripts/review/impeccable-detect.ts
  - scripts/review/impeccable-detector.ts
  - ".claude/rules/design.md"
---

## Decided
- Impeccable (pbakaus/impeccable@fd00b34, Apache-2.0) is vendored from upstream's own `.claude/` build: `.claude/skills/impeccable/` (SKILL.md, references, LICENSE, NOTICE.md) and the documenter and finish-reviewer agents. The first commit is upstream's text unmodified, so updates apply with `git apply -3`; `.claude/skills/impeccable/reference/speely.md` binds it and the clashing references carry one-line "In this repo:" pointers.
- Upstream's engine (the Rust binary behind `scripts/impeccable <verb>`) is not vendored or installed. `npm run design:detect` (`scripts/review/impeccable-detect.ts`) runs upstream's in-page detector bundle (`crates/live/assets/detect-antipatterns-browser.js`, the rule core as WebAssembly) in Playwright's Chromium against loopback pages and refuses port 4183. Chromium launches behind a proxy on 127.0.0.1:1 that nothing answers, bypassed only by `<-loopback>,127.0.0.1,localhost,[::1]`, so no request leaves the machine; an error status exits 1.
- PRODUCT.md and DESIGN.md at the repo root were written from the repo, not by Impeccable's `init` interview. The user's 2026-12-05 design rules live in `.claude/rules/design.md` and are listed as an invariant in `.claude/skills/poteto-mode/references/speely.md`.
- The skill stays model-invocable so a worker can load it with the Skill tool; its two agents carry `disable-model-invocation: true` so the context router never names them as owners.

## Tried and ruled out
- The engine via GitHub releases or the `@impeccable/cli-<os>-<arch>` npm packages: a downloaded native binary whose `context` boot checks `impeccable.style/api/version` and whose concept-seed and decision page ping `/api/roll` and `/api/chosen` by default. Opt-outs exist (`DO_NOT_TRACK=1`, `IMPECCABLE_NO_TELEMETRY=1`, `IMPECCABLE_NO_UPDATE_CHECK=1`, `"telemetry": false` in `.impeccable/config.json`) if the user ever chooses it; it would add the JSX/CSS source scan, `shot` and `--fix`.
- The comp-led build, live mode and the design hook: they need image generation or the engine.

## Watch out
- `cream-palette` fires on the app's cream background, which is the user's pinned brand colour: read it as waived; there is no waiver file.
- Upstream `audit-storage`/`critique-storage` upload reports to Impeccable's cloud ("Saved to Impeccable"); here reports go to `reports/impeccable/`.
- The bundle is injected inline, so the scan needs `bypassCSP` (the server's CSP allows only 'self' scripts). Each page and viewport takes about 10 s (the WebAssembly compile).
- The bundle is 3.6 MB of mostly base64: diffs for review must exclude `.claude/skills/impeccable/detector/` (it is `-diff linguist-generated` and skipped by `scripts/review/format-targets.ts`).
- Upstream init, document, critique, distill, extract, quieter and overdrive ask with AskUserQuestion; the Questions binding in `reference/speely.md` must survive every upstream update.
- A `context.route` handler is not a network guard: Playwright does not route redirect hops or WebSockets through it (the first review caught a 302 to `elsewhere.localhost` getting through). Block at the browser with the proxy instead.
