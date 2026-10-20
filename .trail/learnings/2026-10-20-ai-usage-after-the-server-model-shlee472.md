---
title: ai_usage after the server model removal
author: Shlee472
date: 2026-10-20
branch: lshwan/local-llm-design-only
cost: { minutes: 29, tokens: 130772 }
touches:
  - docs/status/beta-current-status.md
  - docs/status/implementation-progress.md
  - tests/device/helpers/test-server.ts
  - tests/e2e/design-guard.spec.ts
  - app/App.tsx
  - app/model/design-client.ts
  - app/model/local-model.ts
  - app/model/native-model.ts
  - tests/client/design-client.test.ts
  - tests/client/local-model.test.ts
---

## Decided
- Nothing writes ai_usage any more: the server design route and its quota were removed with the server GGUF model. Migration 2 owns the table; only account deletion still deletes from it.

## Tried and ruled out
- Dropping ai_usage in a new migration: not needed for this unit, and account deletion still references it.

## Watch out
- The on-device design learning says "ai_usage is left in place (no migration)"; that predates migration 2. Treat ai_usage as a migration-owned table: shape changes are a new ALTER migration, not a lazy CREATE.
