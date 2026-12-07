---
title: Screens show no Jev or mechanism notice; the privacy policy explains what is sent and how
author: Shlee472
date: 2026-12-07
branch: lshwan/disclosure-removal
cost: { minutes: 14, tokens: 180338 }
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
The no-Jev-notice decision (2026-12-07) reaches the Android capture settings too, but only the collection paragraph lost its mechanism sentence (redaction, Speely server, TypeSafe Jev, not stored). The paragraph under "앱을 보고 있을 때 자동으로 읽기" stays word for word: it is the text the user consents to under the auto-read consent version, so it is a consent, not a notice. What the user's own data does (kept encrypted on the device 7 days / 500 items, confirmed entries saved on the server and visible to shared-ledger members) stays on screen.
In the code: app/native/CapturePanel.tsx; consent version AUTO_READ_DISCLOSURE = "jev-1" in android CaptureStore.java; tests/device/capture.spec.ts asserts the collection paragraph has no "Jev" and the auto-read paragraph still names the Speely server and Jev.

## Watch out
categoryConsentVersion ('categories-v1') is a literal not tied to the wording, so the agreement text changed without a version bump; a new version needs the user's go. The iOS XCUITest keeps a hand copy of categoryAgreement (SpeelyUITests.swift): change both together. Don't re-add a Jev notice to a new screen that sends text; add the feature to the policy's section 3 row instead, and keep tests/server/jev-egress.test.ts as the check on what is sent.
Changing the auto-read paragraph's wording means a new consent version and the user's go; an old consent then stops authorizing uploads. Docs that describe on-screen notices (docs/status/store-submission.md, README) drift easily; point them at the privacy policy and the category agreement.
