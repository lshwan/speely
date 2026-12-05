---
title: App icons and splashes come from one SVG mark through a Chromium rasterizer with our own PNG encoder
author: Shlee472
date: 2026-12-05
branch: lshwan/brand-assets
cost: { minutes: 44, tokens: 213046 }
id: l-7ae7c9d9
scope: repo
status: active
src: agent
touches:
  - docs/status/store-readiness.md
  - scripts/build/brand-icons.ts
  - android/app/src/main/res/values/styles.xml
  - docs/brand/play-store-icon-512.png
  - scripts/build/generate-brand-icons.ts
  - tests/tooling/brand-icons.test.ts
  - android/app/src/main/res/drawable-land-hdpi/splash.png
  - android/app/src/main/res/drawable-land-mdpi/splash.png
  - android/app/src/main/res/drawable-land-xhdpi/splash.png
  - android/app/src/main/res/drawable-land-xxhdpi/splash.png
---

## Decided
Every launcher icon, splash, the Play listing icon and the favicon are generated from one SVG mark (three candidates kept; one constant picks it). Rasterization uses the Playwright Chromium already in devDependencies; no sharp/resvg dependency. The generator encodes PNGs itself with node:zlib so each target states its transparency.
The user delegated the mark design (2026-12-05, "Q8: create one"); the worker picked the leaf. The in-app header BrandMark (spark) was deliberately left as is; picking `spark` aligns icon and header.

## Tried and ruled out
Chromium canvas `toDataURL('image/png')`, even with `getContext('2d', { alpha: false })`, always writes colour type 6 (RGBA). App Store Connect rejects an app icon with an alpha channel even when every pixel is opaque, so the canvas PNG cannot be used for the iOS icon.

## Watch out
- Play's listing icon must be 32-bit (RGBA) while the iOS 1024 icon must be RGB: transparency is per target, not per layout.
- Theme.SplashScreen without installSplashScreen() falls back to the platform default icon on API 31+ unless windowSplashScreenAnimatedIcon is set.
- Changing the mark or colours means rerunning the generator; the test catches a stale favicon/colour file but not stale PNGs.

In the code: scripts/build/brand-icons.ts (selectedMark, iconTargets, encodePng), scripts/build/generate-brand-icons.ts, app/design/brand/*.svg, tests/tooling/brand-icons.test.ts. Rerun: npx tsx scripts/build/generate-brand-icons.ts
