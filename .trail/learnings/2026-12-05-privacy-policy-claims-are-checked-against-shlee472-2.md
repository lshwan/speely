---
title: "Privacy policy claims are checked against code, and the app opens the policy on its build's own origin"
author: Shlee472
date: 2026-12-05
branch: lshwan/privacy-pages
cost: { minutes: 64, tokens: 69002 }
id: l-07da57e1
scope: repo
status: active
replaces: l-9e7081fe
src: agent
touches:
  - app/App.tsx
  - app/account/Auth.tsx
  - app/account/usePrivacyPolicyUrl.ts
  - app/native/CapturePanel.tsx
  - docs/status/store-readiness.md
  - domain/policy-pages.ts
  - infra/README.md
  - infra/scripts/deploy.sh
  - ios/App/App/PrivacyInfo.xcprivacy
  - server/policy-pages/account-deletion.html
---

## Decided
- The privacy policy and account-deletion pages are static HTML served by explicit Fastify routes (they win over the production static wildcard). They carry no scripts or outside resources, so the app's helmet CSP applies unchanged.
- The app builds the policy link from the build's origin. Native shells load the app from a local origin, so they use VITE_PUBLIC_WEB_ORIGIN (release) or VITE_API_ORIGIN (debug). The web build uses the relative /privacy path. A staging or device build therefore opens its own server's policy, never production's.
- Facts the code cannot settle (Jev and Resend legal names and countries, the privacy officer's name, where Cloud Logging and Cloud Trace keep data) are visible [확인 필요] placeholders. deploy.sh refuses to deploy while HEAD has one, and a Vitest test fails on a PR or push to main.
## Tried and ruled out
- Hard-coding https://speely.app/privacy in domain/: staging and device builds would open production's page.
## Watch out
- Retention numbers come from code, not from intent:
  - Android capture: the 7-day expiry is lazy, and the 500 cap rejects new messages rather than evicting old ones.
  - Drafts, design drafts included, expire only when next opened. The unsent transaction and design-save queues have no time limit.
  - Backups are deleted by an asynchronous lifecycle after 7 days, so data can remain about 8 days.
  - The deletion replay record lasts up to ~14 days.
  - The daily Jev usage count lasts about one day.
  - Pattern contributions are linked to the account.
  - Diary design requests also go to Jev.
  - Cloud Trace spans carry account and ledger ids.
- When a retention, flow or provider changes, update the policy pages in the same PR.
In the code: server/policy-pages/, app/account/usePrivacyPolicyUrl.ts, domain/policy-pages.ts, infra/scripts/deploy.sh, tests/server/policy-pages.test.ts, docs/status/store-readiness.md
