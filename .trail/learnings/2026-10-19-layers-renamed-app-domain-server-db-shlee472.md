---
title: "Layers renamed: app/, domain/, server/, db/"
author: Shlee472
date: 2026-10-19
branch: main
cost: { minutes: 28, tokens: 234001 }
touches:
  - ".github/workflows/check.yml"
  - ".gitleaks.toml"
  - android/app/src/main/java/app/speely/diary/CaptureSections.java
  - app/App.tsx
  - app/abort-scope.ts
  - app/account/AccountDeletionPanel.tsx
  - app/account/AccountErasureGate.tsx
  - app/account/DeletionRecoveryNotice.tsx
  - app/account/EmailVerificationPanel.tsx
  - app/account/PasswordPanel.tsx
---

## Decided
- Top-level layers: app/ (client, was src/), domain/ (pure business rules + zod contracts, was shared/), server/ (HTTP + use cases), db/ (migrations). Unit tests: tests/{client,server,domain,db,tooling}/; e2e in tests/e2e/. Older learnings that say src/, shared/ or tests/shared/ mean these folders.
- Server feature pattern: routes.ts / service.ts / repository modules; server/auth/ is the reference slice. Schema changes are appended migrations in db/migrations.ts.
- Client reads typed responses through apiGet(schema, path) with contracts from domain/contracts.ts.

## Tried and ruled out
- A useSession hook extracted mechanically from App(): session state is written from five places (logout, erasure gate, retry, consent, loadMe); it needs a session/ledger-scope state design first.

## Watch out
- Path rewrites must not touch native trees: android/app/src/... contains "src/main".
- Web-build evidence and native readiness manifests recorded before the renames key hashes by old paths and will not verify until regenerated.
