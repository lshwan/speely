---
title: "Personal-data redaction: redactIdentifiers wired into Jev merchant egress"
author: Shlee472
date: 2026-10-20
branch: lshwan/redact-identifiers
cost: { minutes: 1, tokens: 16280 }
touches:
  - app/model/category-client.ts
  - server/model/jev-category.ts
  - tests/client/category-client.test.ts
  - tests/server/jev-category.test.ts
---

## Decided
- redactIdentifiers had no callers, but it is not dead: ImportDialog (Jev on by default) and TableImportReview send extracted merchants to /api/categories/suggest -> TypeSafe before the user reviews the row, and prepareExtractionReview accepts a merchant holding a phone or card number if it is a substring of the raw text. It now runs on merchants in app/model/category-client.ts and again in server/model/jev-category.ts before the upstream call.
- Paths ruled clean: Fastify logger:false; no console.* in app/server/domain; no logging in android main or ios; error handler returns fixed messages + zod field paths; transactionInputSchema strict with no raw text, sourceKey is SHA-256; raw import text only in encrypted local drafts; Android CaptureStore AES-GCM; server model (design/chat) never sees card text.

## Tried and ruled out
- Deleting redactIdentifiers as dead code: a first review pass caught the Jev egress above.
- Redacting raw text in import drafts: they hold the user's own source by design (encrypted, for restore and sourceKey derivation).

## Watch out
- The duplicate-review 409 echoes the caller's candidate rows by design; it is the one error response with row values.
- redactIdentifiers only covers unmasked mobile phone (01x), resident-number, 15-16-digit card and email patterns; landlines and masked cards (1234-****-****-5678) pass through.
