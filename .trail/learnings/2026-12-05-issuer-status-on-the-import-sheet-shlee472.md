---
title: "Issuer status on the import sheet comes from the eval corpus, and only a user-accepted real run can say verified"
author: Shlee472
date: 2026-12-05
branch: lshwan/issuer-status
cost: { minutes: 18, tokens: 168163 }
id: l-3da8ca96
scope: repo
status: active
src: agent
touches:
  - domain/extraction/issuer-support.ts
  - app/import/IssuerStatus.tsx
  - app/import/SourceImport.tsx
  - app/import/source-input.ts
  - app/import/useSourceImport.ts
  - app/styles/import.css
  - docs/research/extraction-evaluation.md
  - experiments/server-model/extraction-scoring.ts
  - tests/client/source-input.test.ts
  - tests/e2e/issuer-status.spec.ts
---

## Decided
- One table holds each of the nine issuers' status per input path (sms, notification, file, table): real, synthetic or unchecked. A test pins every non-real cell to the extraction eval corpus, so adding or removing a synthetic sample means updating the table in the same change.
- A cell is synthetic only if a synthetic sample for that issuer and path expects at least one payment. OTP, bill and ad samples alone do not count.
- The eval's `paste` path is the app's table path. A text file read by Jev is the file path. Spreadsheets open table review, and the eval does not score them.
- real must carry the run date and the report's sample-set hash. Promotion is a manual edit made after the user accepts a private-sample run, because the eval has no accuracy bar yet.
## Watch out
- A component may not import app/import/source-input.ts (architecture component-imports), so the hook exposes the input path.
In the code: domain/extraction/issuer-support.ts, app/import/IssuerStatus.tsx, tests/tooling/issuer-support.test.ts, experiments/server-model/extraction-scoring.ts (issuerInputPathOfSample), docs/research/extraction-evaluation.md.
