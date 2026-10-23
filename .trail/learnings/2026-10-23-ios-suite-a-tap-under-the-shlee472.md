---
title: "iOS suite: a tap under the status bar scrolls to top"
author: Shlee472
date: 2026-10-23
branch: lshwan/ios-refresh
cost: { minutes: 32, tokens: 219735 }
touches:
  - ios/App/SpeelyUITests/SpeelyUITests.swift
---

## Decided
- testSharedCategories lost its tap ("소비 가져오기", and earlier "다이어리 꾸미기") because tapRevealed stopped dragging as soon as XCUITest called the control hittable, while its center sat under the status bar. iOS took the tap as a status-bar tap and scrolled the page to the top; the control never got the click. The recording shows the page still before the tap and jumping to the top right after it.
- tapRevealed now requires the control's center to sit below the status bar (statusBarClearance) and asserts that before tapping, so a failed reveal fails at the reveal.
- It is not an app regression from the accessibility PR (#57): the same failure appears on the pre-#57 web build.

## Tried and ruled out
- Waiting for the element's accessibility frame to stop changing before the tap: categories still failed. The frames show no scrolling at the tap.
- Comparing element screenshots for stillness: also failed, for the same reason.
- #57's scroll-padding-bottom and the diary-grid onFocus reveal: the reveal needs the inspector, which does not exist before edit mode, and WebKit on iOS does not focus buttons on tap.
- Reproducing in Playwright WebKit with iPhone emulation: its synthetic tap clicks fine; it cannot reproduce iOS gestures or the status bar.

## Watch out
- isHittable is true for a control under the status bar or Dynamic Island: the status bar is not part of the app's hit test.
- A "page jumps at the tap" in a recording is the status-bar scroll-to-top, not momentum scrolling.
- Bisect iOS suite runs by the web sourceSha256 in each case's report.json (webBuildEvidence) and by the Swift test hash in summary.json; both change between runs.
- xcresult attachments: `xcrun xcresulttool export attachments --path <xcresult> --output-path <dir>`. The screen recording is H.264, which Playwright's ffmpeg cannot read; extract frames with AVAssetImageGenerator. Video time ≈ attachment timestamp minus the recording's timestamp, and the recording starts at the test's t = 0.
- A UI hierarchy still labelled "다이어리 꾸미기" (not "저장하기") at failure means the tap never clicked.
