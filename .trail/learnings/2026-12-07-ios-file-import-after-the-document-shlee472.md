---
title: "iOS file import: after the document picker closes, one accessibility read can stall a whole wait, so the test waits for the text in fresh rounds and re-picks o…"
author: Shlee472
date: 2026-12-07
branch: lshwan/ios-picker
cost: { minutes: 9, tokens: 130663 }
id: l-c6b4b25e
scope: repo
status: active
src: agent
touches:
  - ios/App/SpeelyUITests/SpeelyUITests.swift
---

## Decided
- Staging I14 (testNativeTableImport, dev d929d80, 2026-12-07) looked like a dropped pick but was not. Measured: the pick tap hit the centre of the file thumbnail inside the cell found by name; the screen recording shows the picker gone, the file input naming speely-synthetic-card.xlsx and both merchants in the text by ~3 s after the tap.
- Measured: the test's one predicate read started 1.4 s after the tap, logged "Ignoring failure to get hierarchy for remote element in process <picker> (kAXErrorInvalidUIElement)" and did not return until the 20 s wait was spent. Passing siblings (I15, I16) re-read every ~5 s and their first read began ~1.6 s after the tap.
- Inferred, not proven: a read that lands while the picker's remote view service tears down stalls inside XCTest, and the failure snapshot it leaves is stale (picker still in the tree, text empty).
- The test now waits for the text in rounds, each a fresh XCTNSPredicateExpectation. Only if the file input (button "내역 파일") still names no file does it pick again (bounded tries); if it names the file but the text never filled, it fails with that message.

## Tried and ruled out
- Retrying the pick on "선택한 파일 없음" read from the failure snapshot: that snapshot was stale, so a retry driven by it would have re-picked a file that had already landed.

## Watch out
- Do not trust the XCTest UI snapshot at a failure that follows a stalled read; check the screen recording (AVAssetImageGenerator frames; video t ≈ log t + the gap between the recording's and the test's start).

In the code: ios/App/SpeelyUITests/SpeelyUITests.swift `importSyntheticCardFile`, `waitForSyntheticCardText`, `pickSyntheticCardFile`.
