---
title: Jev egress check against the production entry point
author: Shlee472
date: 2026-10-22
branch: lshwan/jev-redaction
cost: { minutes: 27, tokens: 195686 }
touches:
  - README.md
  - server/model/jev-client.ts
  - tests/server/jev-double.ts
  - tests/server/jev-egress-preload.mjs
  - tests/server/jev-egress-server.ts
  - tests/server/jev-egress.test.ts
  - domain/extraction/extraction.ts
  - tests/domain/domain.test.ts
  - domain/merchant-anonymity.ts
---

## Decided
- tests/server/jev-egress.test.ts runs server/index.ts with NODE_ENV=production (or a built image via SPEELY_JEV_EGRESS_IMAGE + docker) and loads tests/server/jev-egress-preload.mjs with `node --import`; the preload redirects every non-loopback fetch to a local recorder, so no production code gained a Jev-endpoint override.
- Each Jev feature (extraction, columns, category, chat, design) is driven through the HTTP API with synthetic identifiers and a seeded two-member household; assertions pin the endpoint, header allowlist, top-level body keys, a strict state schema and question-name allow-list per step, question/criteria shapes, and scan for identifiers, ledger merchants, amounts, household names and the group category. A test pins the covered features to `jevFeatures`, so a new feature fails until it is covered.
- The check found hyphenated bank account numbers passing redactIdentifiers; it now redacts hyphenated digit groups of 10-14 digits as [계좌번호].

## Tried and ruled out
- Redacting unhyphenated 10-14 digit runs as accounts: would also eat compact timestamps (yyyymmddhhmmss) in statements.
- An env var to override the Jev endpoint in production code: a key-bearing request redirect switch does not belong in the shipped server.

## Watch out
- Re-wrapping a Request in the preload adds `transfer-encoding`; it is on the header allowlist.
- Names the user types inside card text are not pattern-redactable and are allowed by policy; only ledger-only household names are asserted absent.
- The recorder's scripted answers are what drive extraction into the line-by-line and span-choice requests (multiplePayments yes for multi-line text, segment picks by the instruction's quoted segment); a default answer leaves both paths unexercised.
- Image mode needs the recorder on 0.0.0.0 and `host.docker.internal:host-gateway`.
