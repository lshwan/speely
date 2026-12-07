---
title: "iOS table import: the approval checkbox tap can be dropped by the live refresh, so the test turns it on until it reads on"
author: Shlee472
date: 2026-12-06
branch: lshwan/ios-jev-table
cost: { minutes: 8, tokens: 208368 }
id: l-05daed69
scope: repo
status: active
src: agent
touches:
  - ios/App/SpeelyUITests/SpeelyUITests.swift
---

## Decided
- Staging I15 (testNativeJevTableImport, dev 73bfb76, 2026-12-07) failed because the table review's approval checkbox ("선택·제외한 행 … 확인했습니다.") stayed off after the test's single tap. The preview button stayed disabled, its tap did nothing, and no Jev request was ever sent. The test then waited 300 s for "확인한 내역 2건 등록".
- Measured: the screen recording shows the checkbox off from the tap until the end of the run. The tap was 0.29 s before the 30 s live-refresh GET reached the server. In four sibling cases (I12, I14, I16, I17) the same tap sequence was at least 4 s from a refresh and worked.
- Inferred, not proven: WebKit drops a tap that lands while a live refresh commits, the same as the dropped import-mode tap on 2026-10-26.
- The XCUITest now turns each approval on through `turnOn`. It taps only while the value is not "1" (3 taps, 3 s each) and fails with a named message. It also waits for the preview button to be enabled before tapping it.

## Tried and ruled out
- An app reload or lost import state: the repeated GET rounds are the normal 30 s live refresh, one round every 30 s. Every mapping, the card issuer and both row ticks stayed on screen.
- The client skipping Jev for this account: the account agreed at sign-up (consent.granted in the server records), and the preview never started.

## Watch out
- A checkbox is a toggle. Never retry it blindly; read its value before each extra tap, or a late tap turns it back off.
- How this was found: `xcrun xcresulttool export attachments`, then frames from the screen recording through AVAssetImageGenerator (ffmpeg is not installed). Line the frames up with the server records: test start in UTC is the "Start Test at" time minus 9 h.

In the code: ios/App/SpeelyUITests/SpeelyUITests.swift `turnOn`, `reviewTable`, `selectNextRowBatch`, `cancelCategorySuggestionAndReselect`.
