---
title: "Privacy policy claims are checked against code, and the app links to the canonical policy address"
author: Shlee472
date: 2026-12-05
branch: lshwan/privacy-pages
cost: { minutes: 26, tokens: 222531 }
id: l-9e7081fe
scope: repo
status: active
src: agent
touches:
  - docs/status/store-readiness.md
  - server/policy-pages/privacy.html
  - server/policy-pages/account-deletion.html
  - app/App.tsx
  - app/account/Auth.tsx
  - app/native/CapturePanel.tsx
  - app/style.css
  - domain/policy-pages.ts
  - server/app.ts
  - server/policy-pages/routes.ts
---

## Decided
- The privacy policy and account-deletion pages are static HTML served by explicit Fastify routes (they win over the production static wildcard). They carry no scripts or outside resources, so the app's helmet CSP applies unchanged.
- The app links to the absolute https://speely.app/privacy address, because the native shells load the app from a local origin (capacitor://localhost, https://localhost), not the server. Taps open the system browser.
- Facts the code cannot settle (Jev and Resend legal names and countries, the privacy officer's name, where the Cloud Logging _Default bucket lives) are shown as visible [확인 필요] placeholders, not guessed.
## Watch out
- Retention numbers in the policy come from code, not from intent. Things that contradicted the first draft:
  - Android capture: the 7-day expiry is applied lazily, and the 500 cap rejects new messages rather than evicting old ones.
  - The deletion replay record keeps the account id and the successors' ids for up to ~13 days.
  - The per-account daily Jev usage count lasts about one day.
  - Pattern contributions are linked to the account, not pseudonymous.
  - Diary design requests are also sent to Jev.
- The _Default log bucket has no location set in Terraform, so it defaults to global.
- When a retention, flow or provider changes, update the policy pages in the same PR.
In the code: server/policy-pages/, domain/policy-pages.ts, tests/server/policy-pages.test.ts, docs/status/store-readiness.md
