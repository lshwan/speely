---
title: Fastify start-up lines and log.rejected
author: Shlee472
date: 2026-10-23
branch: lshwan/startup-log-rejected
cost: { minutes: 4, tokens: 105711 }
touches:
  - server/index.ts
  - server/model/model-downloads.ts
  - server/telemetry/server-logger.ts
  - tests/server/server-logger.test.ts
  - tests/server/startup-log.test.ts
---

## Decided
- Fastify's "Server listening at <address>" line is dropped, not allow-listed: `app.listen` gets `listenTextResolver: listeningTextResolver` (server/telemetry/server-logger.ts), whose fixed text the pino logMethod hook discards. The `server.listening` record (port only) carries the value. This supersedes the "suppressing it was ruled out" note in the 2026-10-21 structured-logging learning.
- @fastify/static's missing-root warning is suppressed (`suppressWarning: true`) for the `.models` root and not logged: the download route checks the file per request and its 503 shows in `http.request`.
## Watch out
- tests/server/startup-log.test.ts spawns server/index.ts in a temp cwd (via `import.meta.resolve('tsx')`) and fails on any `log.rejected` from start to SIGTERM; a new Fastify plugin that logs free text at registration will trip it.
