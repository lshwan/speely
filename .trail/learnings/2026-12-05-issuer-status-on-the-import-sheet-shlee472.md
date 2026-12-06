---
title: "Issuer status on the import sheet names its evidence: a synthetic sample, or a real eval report checked by a script"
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
  - tests/tooling/issuer-support.test.ts
  - tests/e2e/issuer-status.spec.ts
  - experiments/server-model/issuer-evidence.ts
  - experiments/server-model/check-issuer-support.ts
---

## Decided
- One table holds each of the nine issuers' status per input path (sms, notification, file, table): real, syntheticSample or unchecked.
- syntheticSample means only "the eval corpus has a made-up sample with a payment for this cell". It does not mean the eval ran or passed. A test pins these cells to the corpus, so adding or removing a sample means updating the table in the same change. OTP, bill and ad samples alone leave a cell unchecked.
- real names a split, a date and the report's samples:private hash. check-issuer-support.ts checks it against a completed private report of that split that matched at least one row in the cell's group, counting real de-identified samples only (the report's realSampleGroups). A private folder may also hold synthetic samples, and the plain groups pool both. Reports are git-ignored, so CI cannot run this check; the PR that promotes a cell carries its output. Which results count as accepted is the user's call, since the eval has no accuracy bar.
- The eval's `paste` path is the app's table path. A text file read by Jev is the file path. While table review (column suggestion) is open, which covers spreadsheets and pasted text the user opened as a table, no status is shown: the eval never scores that reading.
## Tried and ruled out
- Calling corpus-backed cells "합성 자료로 확인": nothing proved the eval ran on them, so the claim was stronger than its evidence.
- Showing the strip as its own row: it added about 52px to the sheet and made it scroll at 1440x900. It now sits on the 카드 사용 원문 label line and opens as an overlay.
## Watch out
- A component may not import app/import/source-input.ts (architecture component-imports), so the hook exposes the input path.
- touch.css gives every summary a 44px minimum height. The strip reaches up into the label's top margin and ends exactly at the text box. The e2e spec checks that it adds no scroll height, open or closed, and that it does not overlap the text box.
- The open panel floats over the text box, so Escape closes it (the event is stopped before the sheet's own Escape) and so does focus leaving it. The summary click sets the open state itself: the native details toggle event arrives a task later, and a focus move before that left the panel open.
- The shipped table has no real cell, and no CI test asserts that. A promoting PR runs check-issuer-support.ts against the reports instead.
In the code: domain/extraction/issuer-support.ts, app/import/IssuerStatus.tsx, experiments/server-model/issuer-evidence.ts, check-issuer-support.ts, tests/tooling/issuer-support.test.ts, tests/e2e/issuer-status.spec.ts, docs/research/extraction-evaluation.md.
