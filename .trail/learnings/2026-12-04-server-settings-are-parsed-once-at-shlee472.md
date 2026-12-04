---
title: "Server settings are parsed once at start-up, in two stages"
author: Shlee472
date: 2026-12-04
branch: lshwan/server-settings-once
cost: { minutes: 11, tokens: 170078 }
id: l-a98eb770
scope: repo
status: active
src: agent
touches:
  - scripts/review/lint-baseline.json
  - server/index.ts
  - server/server-settings.ts
  - tests/server/server-settings.test.ts
  - experiments/server-model/eval-jev-chat.ts
  - server/app.ts
  - server/model/jev-client.ts
  - tests/server/ai.test.ts
  - tests/server/categorization-log.test.ts
  - tests/server/design-guard.test.ts
---

## Decided
The server reads the environment only at start-up. Telemetry settings are parsed first, because the logger needs them. All other settings are parsed in one call after the logger and the uncaughtExceptionMonitor exist, so an invalid setting is still logged as server.error. A new setting belongs in that parse and reaches its feature as a typed value; feature modules never read process.env.

## Tried and ruled out
Parsing everything in one call before the logger exists. An invalid mail, database or app-link setting would then crash with plain stderr and no structured server.error record, which was not how start-up failures were reported before.

## Watch out
Tests pass settings directly, for example createApp({ jevApiKey }) or new JevClient(store, { apiKey }). Do not bring vi.stubEnv back for server modules. A missing-key case starts a second app or client that has no key.

In the code: server/server-settings.ts (serverSettings), server/index.ts, server/mail/transactional-mail.ts (mailSettings), server/model/jev-client.ts, tests/server/server-settings.test.ts.
