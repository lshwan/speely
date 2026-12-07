---
title: Screens show no Jev or mechanism notice; the privacy policy explains what is sent and how
author: Shlee472
date: 2026-12-07
branch: lshwan/disclosure-removal
cost: { minutes: 12, tokens: 157068 }
id: l-3f5d8946
scope: repo
status: active
src: agent
touches:
  - DESIGN.md
  - server/model/jev-category.ts
  - PRODUCT.md
  - app/design/DesignPromptBar.tsx
  - app/import/CategoryConsent.tsx
  - app/import/SourceImport.tsx
  - app/import/TableReviewSteps.tsx
  - app/ledger/Chat.tsx
  - domain/extraction/jev-extraction.ts
  - domain/jev-category.ts
---

## Decided
User decision (2026-12-07): "it's user line, and user don't need to know about the jev and mechanism inside"; "delete the line fully except Drafts". The extraction, column-suggestion, chat, category ('agreed' state) and diary-design notices are gone from the screens. What stays on screen: the drafts line "이 기기에 7일간 암호화 보관해요" (shared Disclosure expander), the category agreement as consent in plain words (merchant names kept anonymously up to 90 days, no Jev), and the Android auto-read consent. The privacy policy carries the mechanism: what each feature sends, redaction on app and server, the Speely server hop, TypeSafe Jev, nothing stored there but the categorization log.
In the code: domain/jev-category.ts (categoryAgreement, categoryRetentionNotice), app/import/CategoryConsent.tsx, server/policy-pages/privacy.html, .claude/rules/coding-style.md and design.md.

## Watch out
categoryConsentVersion ('categories-v1') is a literal not tied to the wording, so the agreement text changed without a version bump; a new version needs the user's go. The iOS XCUITest keeps a hand copy of categoryAgreement (SpeelyUITests.swift): change both together. Don't re-add a Jev notice to a new screen that sends text; add the feature to the policy's section 3 row instead, and keep tests/server/jev-egress.test.ts as the check on what is sent.
