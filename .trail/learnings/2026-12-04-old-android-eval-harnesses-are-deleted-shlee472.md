---
title: Old Android eval harnesses are deleted; git history is their archive
author: Shlee472
date: 2026-12-04
branch: lshwan/delete-android-evals
cost: { minutes: 9, tokens: 25461 }
id: l-742c879c
scope: repo
status: active
replaces: l-81d42e
src: agent
touches:
  - tests/acceptance/coverage-map.md
  - scripts/review/lint-baseline.json
---

## Decided
- User decision (2026-12-04): delete the old Android eval and verify harnesses rather than keep them as reproducers of evidence cited in docs. Git history keeps them; the Playwright device suite (`tests/device/`, `npm run test:device`) checks phone behaviour now. This takes over from the Oct 19 cleanup learning's "kept as candidates" call.
- Docs citing a deleted harness keep their evidence and gain one note under the title linking the harness folder at the last commit that had it; `tests/acceptance/coverage-map.md` marks each "removed; last at <sha>" inline.
- Carried from the Oct 19 learning: unused exports are proven by searching each exported name across every tracked file except its own module; unused locals come from oxlint's no-unused-vars; similarly named test pairs (startup vs startup-reconnect, create vs edit response loss) cover different branches.

## Tried and ruled out
- Deleting the 7 instrumentation classes in `android/app/src/androidTest/` and `prepare-capture-section-fixtures.ts`: they are native tests and the fixture preparer `CaptureSectionsTest` needs (it must build expectations from the current TypeScript framing), not harnesses. They lost their only runner in the tree.
- Dropping the `eval-android-password` alternative from the `.gitleaks.toml` allowlist: it matches SHA manifest lines inside old local report files, so removing it only adds false positives.

## Watch out
- Keep `physical-device.ts`, `installed-app-origin.ts`, `android-current-page.ts`, `phone-shape.ts` and `set-phone-shape.ts`: the device suite, the exploratory driver and the phone-shape tooling use them. The fault proxies and `web-build-evidence.ts` are shared with the iOS suite.
- Before editing, check other worktrees with `git -C ../<worktree> status --short`: parallel workers keep uncommitted edits there that branch diffs do not show.
- Matching file names in Korean docs: Python's `\w` matches Hangul, so a boundary like `(?![\w-])` misses `name.ts는`. Use an ASCII class.

In the code: last commit with the harnesses is 6ec15744d726d937fcaefb6b3b9ae2457f6ea567; lint baseline 1024 → 769 (−255).
