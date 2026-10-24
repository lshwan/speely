---
title: "Real Jev key guard: new home and dev/beta servers"
author: Shlee472
date: 2026-10-24
branch: lshwan/real-jev-only
cost: { minutes: 20, tokens: 88578 }
touches:
  - README.md
  - docs/features/backup-recovery.md
  - docs/process/environments.md
  - docs/research/jev-evaluation.md
  - docs/validation/usability-test.md
  - package.json
  - playwright.compiled.config.ts
  - playwright.config.ts
  - playwright.device.config.ts
  - scripts/device/exploratory/run-session.ts
---

## Decided
- The key guard `requireJevKey` lives in scripts/operations/jev-key.ts. It moved there from scripts/device/ because the e2e configs, the acceptance server and the local beta call it too.
- `npm run dev:server` runs scripts/operations/dev-server.ts. That file checks the key, then dynamically imports server/index.ts, so the check runs before the server starts. `npm run beta:local` (local-beta.ts) also refuses to start without a non-production TYPESAFE_API_KEY.
- server/index.ts itself does not require a key. Vitest and tests/server/jev-egress.test.ts spawn it keyless or with a stub key.
- e2e specs that stub only /api/extraction/read uncheck "읽은 뒤 Jev로 분류 제안 받기", so they make no unaccounted real category call. Don't add a route stub instead.

## Tried and ruled out
- Putting the key check inside server/index.ts: it would break the keyless Vitest and egress-test spawns.
- Asserting the real Jev's column pick in table-review.spec.ts: the header pair is deliberately ambiguous (결제원금 is a decoy). The spec waits for the suggestion response, then maps the columns by hand.

## Watch out
- A static `import` of server/index.ts in an entry point runs before any check in that file (ESM hoisting). Keep the dynamic import.
