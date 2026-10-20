---
title: "DB hardening: migrated feature tables, member departure cleanup, privacy log"
author: Shlee472
date: 2026-10-20
branch: lshwan/db-hardening
cost: { minutes: 16, tokens: 280530 }
touches:
  - db/migrations.ts
  - server/account/account-deletion.ts
  - server/store.ts
  - tests/db/migrate.test.ts
  - tests/server/account-deletion.test.ts
  - tests/server/store.test.ts
  - domain/departed-member.ts
  - server/diary/dashboards.ts
  - server/groups/service.ts
  - server/ledger/transaction-people.ts
---

## Decided
- Migration 2 owns deletion_receipts, device_erasure_keys, ai_usage and category_usage (IF NOT EXISTS adopts ledgers that already have them). Mail-only and model-download tables stay lazy because they exist only when that feature is configured; recovery_quarantine stays lazy because its presence is the signal.
- When a member leaves or deletes their account, server/groups/service.ts clearDepartedMemberReferences runs inside the same Store.atomic. It nulls their id in the other members' widget queries (bumping the revision) and in payerId/consumerId on transactions others own. Migration 3 repairs references that earlier departures left behind, in plain SQL (db/ cannot import domain/).
- The privacy log (account deletions and consent withdrawals, ids and times only) goes through a privacy_log_outbox table written in the same transaction as the change. It is then delivered as one file per entry into a local directory, which a host job uploads create-only to the backup bucket.

## Tried and ruled out
- Uploading to GCS from the server: per infra/README.md, host iptables block the server container's uid from reaching the metadata server, so it cannot get a token.

## Watch out
- Use `trail check --base origin/dev`. The default base is main, which flags hundreds of unrelated files.
- The migration 3 SQL uses json_group_array(... ORDER BY ...), which needs SQLite 3.44 or later. Node 24 bundles 3.51.
