---
title: "iOS duplicate and table-cancel: backdrop tap and dropped mode tap"
author: Shlee472
date: 2026-10-26
branch: lshwan/ios-duplicate-table-cancel
cost: { minutes: 10, tokens: 201159 }
touches:
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - scripts/device/ios/ios-simulator.ts
---

## Decided
- dfc38b2 table-cancel failure (XCTAssertTrue on the "14,000" total) was the final "확인한 내역 2건 등록" tap landing at (86, 849), below the import dialog's clipped bottom (dialog frame maxY 814). WebKit still reported the button hittable, so tapRevealed tapped the backdrop, whose click closes the dialog without saving (no POST /transactions in server.log). tapRevealed now also requires element.frame.maxY to be inside the open import dialog's frame (AX label "소비 가져오기, 웹 대화상자"; the only aria-modal in the app).
- This is a different failure from PR #84's 2b6b1dd table-cancel failure, which failed at an earlier line (~34 s in) and was the post-erase boot screen.
- dfc38b2 duplicate failure: the third "직접 기록" mode tap hit the same point as two earlier taps that worked, but the mode stayed on paste. It landed within ~50 ms of the 30 s live refresh (POST deletion-result + GETs). The tap is idempotent, so selectImportMode checks the switch value "1" and taps again (3 tries).

## Tried and ruled out
- Remount or state reset from the refresh: the ImportDialog key is stable, outbox.ready does not toggle, and entryMode only changes in the onClick.

## Watch out
- How a failing tap was found: xcresulttool export attachments; "Synthesized Event" attachments are NSKeyedArchiver plists whose coordinate.x/y give the real tap point (plistlib, resolve the UIDs in $objects). They are kept only for failing tests.
- To line the recording, xcodebuild t= and server.log times up: test start ≈ attachment timestamp − its t= value; the recording starts at test start.
- Why WebKit dropped the duplicate tap (the content-change observer is suspected) is not proven; it is a hypothesis.
