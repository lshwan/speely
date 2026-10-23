---
title: "zod 4.6 upgrade for audit: size bounds checked before elements"
author: Shlee472
date: 2026-10-23
branch: lshwan/audit-fix
cost: { minutes: 6, tokens: 79996 }
touches:
  - package-lock.json
  - package.json
  - tests/server/api.test.ts
  - scripts/review/format-requirements.txt
---

## Decided
- zod ^4.5.4 → ^4.6.7 and vitest ^5.0.0 → ^5.0.5 clear `npm audit` (zod GHSA-mrhx-c7xc-m3w5 high; vitest/@vitest/mocker moderates). No major jumps; lockfile churn is only vitest's own pinned deps.
- The only parse change that reaches this repo: since zod 4.6.6 (#6652), arrays/sets/maps fail on their `.max()`/`.min()` bound BEFORE elements are parsed. An over-limit array now reports just one `too_big` issue at the array path, so the 400 `fields` for an over-limit transaction save is `['transactions']`, not element paths too. A test in tests/server/api.test.ts pins both the over-limit and the in-bounds shape.

## Tried and ruled out
- Other 4.6 notes (lazy error maps in safeParse, z.emoji, numeric enums, base64/email regex, toJSONSchema, metadata getters): the repo doesn't use them, or (z.email) acceptance was checked identical between 4.5.4 and 4.6.7.

## Watch out
- To prove a test depends on the zod version: `npm i --no-save zod@<old>`, run, then `npm ci` to restore.
- `npm run format:check` needs the pinned ruff venv: `python3 -m venv .cache/format-tools && .cache/format-tools/bin/pip install -r scripts/review/format-requirements.txt`.
- An existing quirk, unchanged by the upgrade: a non-array where `z.array(...).max(n)` is expected also emits a spurious `too_big` "string" issue at the same path.
