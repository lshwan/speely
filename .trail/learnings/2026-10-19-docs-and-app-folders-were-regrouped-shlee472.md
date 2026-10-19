---
title: Docs and app folders were regrouped; where things live now
author: Shlee472
date: 2026-10-19
branch: main
cost: { minutes: 9, tokens: 46878 }
touches:
  - README.md
  - docs/features/android-capture-ownership.md
  - docs/features/android-capture-retries.md
  - docs/features/android-notification-access.md
  - docs/features/android-permissions.md
  - docs/features/backup-recovery.md
  - docs/features/community-patterns.md
  - docs/features/design-drafts.md
  - docs/features/device-erasure.md
  - docs/features/group-categories.md
---

## Decided
- Status docs moved: docs/status/{beta-current-status,beta-readiness,implementation-progress,mvp-plan}.md are the authoritative status (older learnings cite the old flat docs/ paths).
- docs/ groups: status/, features/, validation/, reviews/, research/.
- src/{account,offline,import,design,ledger,model,native}/ with the shell (App, main, api) at the root; server/{account,mail,backup,model}/ with app/index/store/static-web at the root; shared/extraction/ plus ledger contracts at the shared/ root; tests/{client,server,shared,tooling,e2e}/.

## Watch out
- Relocations were done with a path-rewrite pass; evidence reports and .cache/native-*-ready manifests keyed by old source paths no longer verify until regenerated.
- Remaining structure findings not yet done: duplicated AES key routine (keyFor) in src/offline/{design-save-queue,encrypted-drafts,import-outbox}.ts; client response types in src/App.tsx not from shared/ zod contracts; model filename and report paths repeated as literals across scripts/experiments; prepare-extraction-training v1-v3 kept pending user approval to delete.
