---
title: "A new architecture rule needs its own baseline entries seeded by hand, and its test fixtures must not spell what it flags"
author: Shlee472
date: 2026-12-05
branch: lshwan/correct-checks
cost: { minutes: 15, tokens: 224921 }
id: l-02aaf4d1
scope: repo
status: active
src: agent
touches:
  - scripts/review/architecture-baseline.json
  - scripts/review/architecture-rules.ts
  - tests/tooling/architecture-rules.test.ts
  - tests/tooling/format-targets.test.ts
  - scripts/device/ios/ios-conflict-fixture.ts
  - scripts/device/ios/ios-file-fixture.ts
  - scripts/operations/prepare-usability-fixture.ts
  - scripts/review/check-architecture.ts
  - scripts/review/lint-baseline.json
  - app/design/WidgetBody.tsx
---

## Decided
A new check:architecture rule (clock-calendar-date, component-path) lands with its existing violations added to the baseline for that rule only. `--update-baseline` refuses any increase, so the entries are seeded with a throwaway script that recomputes all counts and aborts if any other rule's count differs from the committed baseline.
Rule tests in tests/tooling build forbidden source from placeholders (CLOCK, SEOUL_ZONE, …) or use component paths no file has, because the test file is itself scanned by check:architecture.
The clock-calendar-date architecture rule targets date strings cut from the raw clock (UTC slices, local getters, Intl formatters, a hand-built Seoul time zone). It does not flag seoulDate(new Date()), the helper's intended use, which is fine in event handlers. A clock read during render (the manual-entry date that moved after midnight, #116) belongs to the react(purity) lint, which reports the `const today = seoulDate(new Date())` line in the pre-fix ImportDialog.

## Tried and ruled out
Baselining the rule's own test fixtures, or real component paths used as made-up data in other tests: permanent false entries. Renamed the fixture paths instead.
One shared skip list for the TS and native walks: skipping `build` (for android/ios output) silently dropped scripts/build/*.ts from every rule.
Telling render from handler with a regex in the architecture rules: unreliable, and the lint already does it from the syntax tree.

## Watch out
Run `npm run check:architecture` after adding the rule's tests, not only before; the fixtures fail it otherwise.
When dev moves, reseed only the new rule's entries after the rebase; the orchestrator's "regenerate with --update-baseline" cannot add them.

In the code: scripts/review/check-architecture.ts (SourceTree per walk), scripts/review/architecture-rules.ts (forbiddenPatterns, componentPathViolations), tests/tooling/architecture-rules.test.ts (withClockReads).
The lint baseline counts violations per file and rule, so a file already holding one purity violation can take another clock read unnoticed. Baselined react(purity) entries for render-time clock reads are latent cases of the same midnight bug; lowering them is real work, not baseline churn.

In the code: scripts/review/lint-baseline.json ("react(purity)"), app/design/WidgetBody.tsx, app/import/ImportDialog.tsx (manualStartDate).
