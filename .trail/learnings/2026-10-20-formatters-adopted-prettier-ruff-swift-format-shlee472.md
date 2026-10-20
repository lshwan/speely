---
title: "Formatters adopted: Prettier, ruff, swift-format with a formatted-paths list"
author: Shlee472
date: 2026-10-20
branch: lshwan/style-formatters
cost: { minutes: 22, tokens: 268689 }
touches:
  - scripts/build/inspect-android-bundle.py
  - scripts/build/package-private-native-android.py
  - scripts/build/package-private-native-ios.py
  - scripts/build/prepare-native-android.py
  - scripts/build/prepare-native-ios.py
  - scripts/build/test-ios-wrapper-patches.py
  - scripts/build/test-native-android-gate.py
  - scripts/build/test-native-ios-gate.py
  - scripts/build/verify-android-beta-artifact.py
  - scripts/build/verify-native-android-ready.py
---

## Decided
- Formatters are now adopted (this replaces the Oct 19 "user ruled out a formatter" note): Prettier 3.9.10 (.prettierrc.json: width 100, single quotes, semicolons, trailing commas all, arrowParens avoid), ruff 0.17.1 (ruff.toml: width 100, single quotes, 4-space indent, PEP 8), and Xcode 16.2's swift-format (.swift-format: the dumped defaults, 2-space indent, width 100).
- scripts/review/format.ts runs all three over scripts/review/formatted-paths.json, or over the paths it is given. The CI `format` job runs `npm run format:check`. ruff is pinned in scripts/review/format-requirements.txt and installed into .cache/format-tools locally, or into $RUNNER_TEMP in CI via SPEELY_RUFF_BIN. swift-format is pinned by checking `xcodebuild -version`, because `swift-format --version` prints "main".
- Swift is checked by formatting to stdout and comparing with the file, not with `swift-format lint`, which also enforces non-format rules.
- Equivalence proofs per language. TS: esbuild minifyWhitespace emit is identical. Python: `ast.dump` is identical. Swift: `swiftc -parse` only.

## Tried and ruled out
- Running `--update-baseline` while other work is uncommitted in the same tree: it rewrites every file's entries. Instead, take fresh counts only for the files a commit touches, keep the baseline's key order and don't re-sort; the writer uses localeCompare.
- Fuzzing SheetJS with mutated BIFF8 (.xls) buffers: the library runs out of memory. Mutate only the end of an XLSX buffer, where the ZIP directory is.

## Watch out
- Prettier splits JSX text that ends in a space before an expression into `" ·"{" "}`. esbuild then sees a different children array, but the rendered text is the same. Compare with adjacent string children merged.
- swift-format's format also rewrites syntax: it splits `;` joins and comma-joined `let`s, sorts imports, adds trailing commas and groups digits. So a Swift format commit is not whitespace-only.
- The iOS device harnesses record a SHA-256 of SpeelyUITests.swift and of the crypto sources, so any edit to those files makes old device reports stale.
- lint and check:architecture fail when a baseline is higher than the code needs. Every commit that removes violations must lower that file's entries.
