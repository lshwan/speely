---
title: Tests are expected in this repo; harness rules updated
author: Shlee472
date: 2026-10-19
branch: main
cost: { minutes: 30, tokens: 249478 }
touches:
  - ".github/workflows/check.yml"
  - ".gitleaks.toml"
  - README.md
  - android/native-privacy.gradle
  - docs/account-deletion-review.md
  - docs/account-recovery-review.md
  - docs/android-16-validation.md
  - docs/android-candidate-model-probe.md
  - docs/android-capture-ownership.md
  - docs/android-capture-retries.md
---

## Decided
- The user allows test files in this project: a behaviour change or bug fix lands with a Vitest (preferred) or Playwright test that fails without it. Pure relocations, config values and docs need no test. Device harnesses (scripts/device/) and model evals (experiments/) are not tests; add only when asked.
- Repo layout (Oct 2026): scripts/{build,operations,regression,device/{android,ios}}, security/ scanners, experiments/{extraction,training,server-model,native-probes,corpus}. The synthetic corpus lives in experiments/corpus/, not tests/fixtures/.
- Script files are entry points (top-level await OK) or libraries (exports only), never both. The old "main()" rule matched no file.

## Watch out
- vi.mock('<path>') with a stale path silently mocks nothing; rewrite mock paths when moving modules.
- src/import/read-statement-file.ts loads the worker via new URL('./workbook.worker.ts', import.meta.url); keep them co-located.
- .cache/native-*-ready manifests key hashes by script path; after moves they must be re-prepared.
