---
title: "iOS UI tests reveal a control by dragging the screen's middle until it sits mid-screen, because WebKit calls clipped controls hittable"
author: Shlee472
date: 2026-12-09
branch: lshwan/ios-file
cost: { minutes: 12, tokens: 238886 }
id: l-b2b67182
scope: repo
status: active
src: agent
touches:
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - app/styles/import.css
  - app/styles/shell.css
---

## Decided
- Measured on the dev 55781bab simulator run: the file, file-utf16, csv and import-draft cases picked the file fine (the input is a Button "내역 파일", value "선택한 파일 없음", frame 17,421 359x44). They failed revealing review row 2. The reveal dragged at x = 0.96, which is in the import modal's 16 pt side padding, outside the review list's own scroller (`.step-scroll`). The recording shows the dialog never moved.
- The reveal now drags the screen's middle (x 0.5; from 0.7 to 0.4, or from 0.5 to 0.8) until the control's centre is in the middle band (0.2 to 0.7 of the height). It stops early once a drag no longer moves the control. A control pinned in a footer or header therefore costs at most one extra drag.
- Measured: an XLSX pick opens the table column step at once, which unmounts "카드 사용 원문" and the file input. The pick wait accepts "표 확인 닫기" as landed, then steps back to read the card text and forward again (as the draft-restart path does).
- Measured (categories): "보관" at y 715–760 was half clipped by the framed page body, which ends ≈723 pt (`.main` keeps 95px + safe area for the tab bar at 747). isHittable was true, so nothing scrolled, and the centre tap missed.

## Tried and ruled out
- Trusting isHittable or the screen edge in WKWebView: both report true for a control clipped by an overflow scroller or under the pinned step footer.
- The brief's guess that the transparent file input is not hittable: it was found and tapped, and the picker opened.

## Watch out
- These steps were written from failure evidence. They stay unverified until the next simulator suite run.
- Extracting frames from an xcresult screen recording without ffmpeg: a small AVAssetImageGenerator swift script works. The "UI Snapshot" attachments are partial hit-test trees; the full tree is in the "App UI hierarchy" text attachments.

In the code: ios/App/SpeelyUITests/SpeelyUITests.swift (revealVisibleControl, importSyntheticCardFile, waitForSyntheticCardRead, syntheticCardText, testSharedCategories), app/styles/import.css (.step-scroll), app/styles/shell.css (.main padding-bottom).
