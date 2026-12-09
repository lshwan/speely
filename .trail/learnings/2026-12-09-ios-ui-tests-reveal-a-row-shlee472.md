---
title: "iOS UI tests reveal a row inside its labelled scroller's box, because WebKit calls clipped controls hittable"
author: Shlee472
date: 2026-12-09
branch: lshwan/ios-file
cost: { minutes: 6, tokens: 62497 }
id: l-c684d0e1
scope: repo
status: active
replaces: l-b2b67182
src: agent
touches:
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - app/import/ImportPreview.tsx
  - tests/e2e/import-review-layout.spec.ts
---

## Decided
- WKWebView reports a control as hittable even when its scroller clips it or a pinned footer covers it. Neither isHittable nor the screen edge proves a tap will land.
- Controls in the import review list are revealed inside the list's own box. The list is `role="group"` "가져온 내역", which XCUITest sees as Other with exactly that label and the element's box as its frame. The test drags within that box, never further than the control's distance from the box's middle, until the control lies inside the box.
- Every other control uses the middle band: drag the screen's middle until the control's centre is at 0.2 to 0.7 of the height, and stop once a drag no longer moves it.
- An XLSX pick opens the table check at once. The pick wait accepts that, then steps back to read the card text.
- On a phone, open bulk tools leave the list a ≈70 pt strip. The table case folds "한 번에 바꾸기" before editing row 2.

## Tried and ruled out
- Dragging at the screen's right edge (x 0.96): that is the modal's side padding, outside the list's scroller, so nothing moved (dev 55781bab).
- The middle band alone (PR #195, first head): with 26 rows it scrolled row 2 above the list's top (centre 309, list from ≈420), and the tap hit the header disclosure. With the bulk tools open, every drag started outside the list.

## Watch out
- Open bulk tools crowd the review list on phones. This is a layout observation, not yet a decision.
- The frames of rows and editors are content frames: a row editor's frame can sit at y −661. Clip them against the scroller's box.

In the code: ios/App/SpeelyUITests/SpeelyUITests.swift (revealVisibleControl, revealInside, revealInMiddleBand, reviewList, importSyntheticCardFile, editIssuersInBulk), app/import/ImportPreview.tsx (draft-list group), tests/e2e/import-review-layout.spec.ts.
