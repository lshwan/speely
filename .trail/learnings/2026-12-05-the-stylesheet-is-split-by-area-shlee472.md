---
title: "The stylesheet is split by area over one token file, and a computed-style diff proves each step"
author: Shlee472
date: 2026-12-05
branch: lshwan/design-foundation
cost: { minutes: 76, tokens: 424214 }
id: l-8889f80e
scope: repo
status: active
src: agent
touches:
  - DESIGN.md
  - app/styles/base.css
  - app/styles/dashboard.css
  - app/styles/import.css
  - app/styles/ledger.css
  - app/styles/shell.css
  - scripts/build/brand-icons.ts
  - tests/tooling/design-tokens.test.ts
  - app/App.tsx
  - app/design/BrandMark.tsx
---

## Decided
- app/style.css became app/styles/{tokens,base,shell,auth,dashboard,ledger,import,settings,touch}.css, imported in that order from app/main.tsx. Colours, type steps, radii, shadows and spacing are :root custom properties in tokens.css only; tests/tooling/design-tokens.test.ts fails on a colour literal or a font-size that is not var(--text-*) anywhere under app/, and on a step below 11px.
- The split and the token mapping were done by a throwaway postcss script (selector → area table, literal → token table) and proved with a scripted Playwright walk that dumps getComputedStyle for every element in 14 states at 390x844, 1024x768 and 1440x900, then diffs runs. The pure split had to diff to zero before tokens were applied.
- Type scale 11/12/13/14/16/18/20/24/30/38/43(+80 glyph): the audit's 15 and 17 became 16 and 18 so phone fields keep exactly 16px (iOS focus zoom).
- Unclassed text buttons get the secondary look via `button:where(:not([class]):not([aria-label]))` (specificity of `button`, so any container rule wins). Icon-only buttons have aria-label; nav buttons render class="".
- BrandMark is a span painted with app/design/brand/leaf.svg as a CSS mask in currentColor, so the in-app mark and the generated icons share one file; brand-icons.test.ts checks the mask URL against selectedMark.
- At the 11px text floor an eight-digit calendar day total overflowed its cell on a 360px phone. The amount stays exact (no 만 rounding) and renders as comma-ended chunks, each followed by a <wbr>, so the browser may wrap at separators while textContent stays "12,345,678".

## Tried and ruled out
- Putting the coarse-pointer rules (16px fields, 44px targets) in base.css: area files loaded later then overrode the 16px field size on phones (.mobile-actions select fell to 10px). They live in touch.css, imported last.
- Replacing "," with ",​" in the string: the e2e and device readDiary helpers normalise with /\s+/, which does not match U+200B, so every comparison of a day total would break, and copied text would carry the invisible character.

## Watch out
- Snapping to a scale turns some media overrides into restatements of the base value; delete them (a reviewer flags them as dead code).
- Inline colours in TSX (the gauge gradient in WidgetBody.tsx) are outside the CSS guard.
- Another worker's e2e run holds the default ports 4273/8888; set SPEELY_E2E_PORT and SPEELY_E2E_API_PORT for your own run.

In the code: app/styles/, app/main.tsx, app/design/BrandMark.tsx, tests/tooling/design-tokens.test.ts, tests/tooling/brand-icons.test.ts, DESIGN.md.
- React keys for the chunks are their string offsets, not the map index (lint forbids index keys).

In the code: splitAtThousandsSeparators in app/design/WidgetBody.tsx; tests/e2e/responsive-diary.spec.ts ("a calendar day total of eight digits stays inside its day cell on phones").
