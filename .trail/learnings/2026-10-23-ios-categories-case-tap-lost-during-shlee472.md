---
title: "iOS categories case: tap lost during scroll, not an a11y regression"
author: Shlee472
date: 2026-10-23
branch: lshwan/ios-categories
cost: { minutes: 7, tokens: 173348 }
touches:
  - tests/e2e/zz-probe.spec.ts
---

## Decided
- The iOS suite's testSharedCategories failure ("이번 달, 우리의 소비 편집" button not found) is not caused by PR #57. The same failure appears on the pre-#57 web build (run 1792710171567) and on the #57-only build. Pass and fail runs make identical XCUITest calls.
- Cause: tapRevealed taps as soon as isHittable is true after its reveal drags. The WebView is still scrolling, so iOS uses the tap to stop the scroll and no click reaches "다이어리 꾸미기"; edit mode never opens. The failure video shows the page still gliding and then jumping at the tap.
- The fix belongs in the UI test (wait for a stable element frame after the drags), not in app/.

## Tried and ruled out
- #57's scroll-padding-bottom and the diary-grid onFocus reveal: the reveal needs the inspector, which does not exist before edit mode, and WebKit on iOS does not focus buttons on tap.
- Reproducing in Playwright WebKit with iPhone 13 emulation: its synthetic tap clicks fine. It cannot reproduce gesture-level iOS scrolling.

## Watch out
- Bisect iOS suite runs by the web sourceSha256 in each case's report.json (webBuildEvidence) AND the Swift test hash; both change between runs.
- xcresult attachments: `xcrun xcresulttool export attachments`. The screen recording is H.264, which Playwright's ffmpeg cannot read; extract frames with AVAssetImageGenerator. Video time ≈ attachment timestamp minus the recording's timestamp.
- A UI hierarchy still labelled "다이어리 꾸미기" (not "저장하기") at failure means the tap never clicked.
