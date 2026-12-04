---
title: "The Jev extraction eval replays the app's import path and keeps private and final samples to totals"
author: Shlee472
date: 2026-12-04
branch: lshwan/extraction-eval
cost: { minutes: 45, tokens: 302553 }
id: l-4c29a3c4
scope: repo
status: active
src: agent
touches:
  - experiments/server-model/eval-jev-extraction.ts
  - experiments/server-model/extraction-replay.ts
  - tests/tooling/extraction-eval.test.ts
  - docs/research/extraction-evaluation.md
  - experiments/server-model/jev-call-meter.ts
  - experiments/server-model/extraction-scoring.ts
  - experiments/corpus/extraction/bc-statement-development.csv
  - experiments/corpus/extraction/bc-statement-final.csv
  - experiments/corpus/extraction/samples.json
---

## Decided
- The extraction eval replays the client's own steps (section split, redaction, re-check against the unredacted section) around the server's readExtraction on a real JevClient, instead of HTTP. The client half is a copy of extractWithJev (it calls the app's fetch wrapper), so its file hash is in every report to show drift.
- An extracted row pairs with a labelled one only when a stated amount, date or merchant agrees; ties go to the same purchase/refund kind, then source order. A field the source does not state is labelled null: filling it is "invented", leaving a stated one empty is "missing".
- A 422 or a section with no payment is a scored refusal (a correct rejection when the sample holds no payment); quota, 5xx and network failures stop the run. Failed span-choice calls the app tolerates show up as usage.failedRequests, counted from JevClient's own jev.call outcomes via its logger.
- A sample folder with any real de-identified sample (either split) must have every file git-ignored, and reports call it "private" with one combined hash. Final-split and private samples report aggregates only.

## Tried and ruled out
- Spreadsheet (xlsx/xls) samples: the import dialog opens spreadsheets in table review (column suggestion), not Jev text extraction, so scoring them here would measure a path users do not take by default.
- Counting usage in a fetch wrapper: it missed 200 replies JevClient rejects.

## Watch out
- .orca/drops/ statements are never sent to Jev by rule; the eval does not read them by default. Whether real samples may go to Jev is the user's call.

In the code: experiments/server-model/eval-jev-extraction.ts, extraction-scoring.ts, extraction-replay.ts, jev-call-meter.ts; corpus experiments/corpus/extraction/.
