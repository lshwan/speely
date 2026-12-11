---
name: Speely
description: Shared Korean household ledger with a diary-style dashboard, for Android, iOS and PC web.
colors:
  brand-forest: '#48543b'
  brand-paper: '#f7f4ee'
  primary: '#4c6041'
  primary-deep: '#3c4f32'
  on-primary: '#ffffff'
  ink: '#343a30'
  ink-muted: '#5f6654'
  ink-leaf: '#5c684b'
  sage: '#8c9f73'
  sage-wash: '#e9efdf'
  sage-badge: '#dbe5cd'
  border-field: '#7e8163'
  hairline: '#e5e7d8'
  hairline-strong: '#d9dfce'
  surface: '#ffffff'
  surface-paper: '#fffdf8'
  surface-chrome: '#fbfcf6'
  surface-chrome-glass: '#fbfcf6f5'
  surface-sunken: '#f0f2e9'
  surface-warm: '#ede5d9'
  glass: '#ffffffdd'
  glass-faint: '#ffffff80'
  edge-translucent: '#535b3910'
  scrim: '#222a2455'
  danger-ink: '#974f37'
  danger-surface: '#fff0eb'
  danger-edge: '#c0684a'
  warning-ink: '#7a5523'
  warning-surface: '#fff6e8'
  warning-edge: '#9a7a45'
  ochre-ink: '#6e633a'
  ochre-wash: '#fbf4d588'
  canvas-paper: '#f7f4ee'
  canvas-peach: '#fff1ed'
  canvas-sage: '#edf1e8'
  canvas-midnight: '#e3e7eb'
  widget-total: '#f0e9db'
  widget-note: '#f4e5b4'
  widget-bars: '#e7eee5'
  white: '#ffffff'
  black: '#000000'
typography:
  brand-wordmark:
    fontFamily: "system-ui, -apple-system, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif"
    fontSize: 38px
    fontWeight: 800
    letterSpacing: -2px
  display:
    fontFamily: "system-ui, -apple-system, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif"
    fontSize: 43px
    fontWeight: 500
    lineHeight: 1.5
  headline:
    fontFamily: "system-ui, -apple-system, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif"
    fontSize: 30px
    fontWeight: 700
    letterSpacing: -1.2px
  amount:
    fontFamily: "system-ui, -apple-system, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif"
    fontSize: 43px
    fontWeight: 600
    letterSpacing: -1.7px
  title:
    fontFamily: "system-ui, -apple-system, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif"
    fontSize: 18px
    fontWeight: 700
    letterSpacing: -0.5px
  widget-title:
    fontFamily: "system-ui, -apple-system, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif"
    fontSize: 13px
    fontWeight: 600
  body:
    fontFamily: "system-ui, -apple-system, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.8
  body-small:
    fontFamily: "system-ui, -apple-system, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif"
    fontSize: 12px
    fontWeight: 400
  button:
    fontFamily: "system-ui, -apple-system, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif"
    fontSize: 12px
    fontWeight: 600
  label:
    fontFamily: "system-ui, -apple-system, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif"
    fontSize: 11px
    fontWeight: 400
  hand:
    fontFamily: "'Gowun Dodum', system-ui, sans-serif"
    fontSize: 20px
    fontWeight: 400
    lineHeight: 1.9
  receipt:
    fontFamily: "ui-monospace, Menlo, Consolas, monospace"
    fontSize: 12px
    fontWeight: 400
rounded:
  paper: 2px
  sm: 8px
  md: 12px
  lg: 18px
  pill: 999px
  round: 50%
spacing:
  2xs: 2px
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 20px
  2xl: 24px
  3xl: 32px
  4xl: 40px
  5xl: 48px
  6xl: 64px
  7xl: 80px
components:
  button-primary:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.on-primary}'
    typography: '{typography.button}'
    rounded: '{rounded.sm}'
    padding: '{spacing.md} {spacing.xl}'
  button-primary-hover:
    backgroundColor: '{colors.primary-deep}'
  button-secondary:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.ink}'
    typography: '{typography.button}'
    rounded: '{rounded.sm}'
    padding: '{spacing.md} {spacing.xl}'
  button-secondary-hover:
    backgroundColor: '{colors.surface-sunken}'
  input:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.ink}'
    rounded: '{rounded.sm}'
    padding: '{spacing.md}'
  panel:
    backgroundColor: '{colors.surface-paper}'
    rounded: '{rounded.md}'
    padding: '{spacing.3xl}'
  widget:
    backgroundColor: '{colors.surface}'
    rounded: '{rounded.md}'
    padding: '{spacing.2xl} {spacing.3xl}'
  widget-note:
    backgroundColor: '{colors.widget-note}'
    textColor: '{colors.ochre-ink}'
    typography: '{typography.hand}'
    rounded: '{rounded.paper}'
  modal:
    backgroundColor: '{colors.surface-paper}'
    rounded: '{rounded.lg}'
    padding: '{spacing.3xl}'
    width: 650px
  nav-sidebar:
    backgroundColor: '{colors.surface-chrome}'
    width: 236px
    padding: '{spacing.3xl} {spacing.2xl}'
  nav-item-active:
    backgroundColor: '{colors.sage-wash}'
    textColor: '{colors.primary}'
    rounded: '{rounded.sm}'
    padding: '{spacing.lg}'
  nav-tab-bar:
    backgroundColor: '{colors.surface-chrome-glass}'
    height: 72px
  chip-category:
    backgroundColor: '{colors.surface-sunken}'
    textColor: '{colors.ink-muted}'
    rounded: '{rounded.sm}'
    padding: '{spacing.xs} {spacing.sm}'
  banner-error:
    backgroundColor: '{colors.danger-surface}'
    textColor: '{colors.danger-ink}'
    rounded: '{rounded.sm}'
    padding: '{spacing.md} {spacing.lg}'
  banner-success:
    backgroundColor: '{colors.sage-wash}'
    textColor: '{colors.primary}'
    rounded: '{rounded.sm}'
    padding: '{spacing.md} {spacing.lg}'
---

# Design System: Speely

This file records the incumbent system as it ships today, plus the user's binding rules of 2026-12-05. Names and descriptions use the user's own words: PRODUCT.md, `.claude/rules/design.md` ("숫자 너머 우리의 일상을 기록하는 곳", the leaf, dark green and cream) and the app's Korean copy ("우리의 소비 다이어리", "다이어리 꾸미기"); where the user has no word for a colour, its name says what it does. Lines still tagged (inferred) are readings the user has not confirmed. Everything else traces to the file it names, or to the brand files PR #127 added (`app/design/brand/`, `scripts/build/brand-icons.ts`).

**Tokens.** `app/styles/tokens.css` is the one source for every colour, type step, radius, shadow and spacing value; the frontmatter mirrors it, and the prose below names each token's roles. Two sets of colours live outside it: the widget default fills in `domain/templates.ts`, and the gauge ring's inline gradient in `app/design/WidgetBody.tsx`, left for the dashboard unit.

## Overview

**North Star: "우리의 소비 다이어리", 숫자 너머 우리의 일상을 기록하는 곳** (the dashboard's own title, and the user's phrase for the product)

Speely is the household's spending diary: the numbers, and the everyday life behind them, kept together and decorated the way the household likes (다이어리 꾸미기). Cream carries dark green and lighter greens, as the leaf does on the splash. The dashboard is made of paper objects: a taped sticky note in a handwriting face, a receipt with a dashed rule and a CSS barcode, a month calendar, a gauge and stickers. Widgets can tilt up to 8 degrees either way. The chrome around them stays quiet: hairline borders, near-invisible shadows and small type (inferred).

Density is low on desktop and tight on phones (inferred). The phone layout keeps every section but shrinks the type, down to the 11px floor. The system is light only. All four dashboard themes are light canvases, and the Android window theme requests dark status-bar icons for that reason (`docs/features/native-system-bars.md`).

The user's two rules of 2026-12-05 bind this system above any inferred taste. Visuals carry meaning before sentences do (rule 1). Plain pages fit one screen, and only the dashboard scrolls (rule 2). Both appear in full under Layout, Components and Do's and Don'ts.

**Key Characteristics:**

- A Cream canvas (`brand-paper`), with Dark Green for the brand and Button Green for actions.
- Paper and stationery metaphors on the dashboard: tape, notes, receipts, rotation.
- One sans family for chrome, with handwriting and serif faces only inside widgets and the sidebar tagline.
- Flat surfaces with hairline borders. Visible shadows only on floating layers.
- Fixed left sidebar on desktop and tablet. Bottom tab bar on phones.
- No motion. Hover and state changes swap colours instantly.

## Colors

Dark green and lighter greens on cream, with grey-green text. The user names three things: the leaf, dark green and cream. Every other name below says what the colour does.

**Tokens.** Every colour, type size, radius, shadow and spacing step is a custom property on `:root` in `app/styles/tokens.css`, and the frontmatter mirrors it. The area stylesheets (`app/styles/{base,shell,auth,dashboard,ledger,import,settings,touch}.css`, imported in that order from `app/main.tsx`) read only `var(--…)`. `tests/tooling/design-tokens.test.ts` fails on a colour literal outside the token file, a `font-size` that is not a `--text-*` step, or a step below 11px. A new colour or size is a new token, not a literal.

### Primary

- **Dark Green** (`brand-forest`): the wordmark colour and the brand's dark green. PR #127 made it the launcher-icon tile, the favicon tile and the splash mark (`brandColors.ink` in `scripts/build/brand-icons.ts`, `ic_launcher_background` in `brand_colors.xml`). It reaches 7.34:1 on `brand-paper`.
- **Button Green** (`primary`): primary buttons, the 3px focus ring, the app-wide `accent-color` of checkboxes, radios and sliders, the active nav and tab labels, success text and the calendar's today disc. White (`on-primary`) on it reaches 6.87:1. Hover deepens it to **Pressed Button Green** (`primary-deep`).
- **Link Green** (`ink-leaf`): green-tinted secondary text for links, the prompt bar, avatar initials and the chat intro. 4.55:1 on `sage-badge`.

### Secondary

- **Light Green** (`sage`): non-text green accents: bar fill, status dot, selected-widget outline, active-tab underline, the brand mark beside the wordmark and decorative glyphs.
- **Selected Green and Badge Green** (`sage-wash`, `sage-badge`): selected, success, avatar and chat-bubble surfaces, and the nav badge. `sage-badge` is the darkest light surface in the system. `domain/widget-ink.ts` measures widget backgrounds against it.

### Tertiary

- **Note, Total and Bar fills** (`widget-note`, `widget-total`, `widget-bars`): the default fills of the generated dashboard's note, total and bar widgets (`domain/templates.ts`). Widgets default to `white`. Users and the on-device design model (its request checked by Jev) can set any `#rrggbb` fill.
- **Handwriting Brown** (`ochre-ink`): the brown handwriting colour on notes and the import draft notice.
- Stationery accent, decorative only: `ochre-wash` (the note's tape strip).

### Neutral

- **Cream** (`brand-paper`): the root background, the default `paper` theme canvas, and `<meta name="theme-color">`. PR #127 made it the splash background and the favicon mark (`brandColors.paper`).
- **Theme canvases** (`canvas-paper`, `canvas-peach`, `canvas-sage`, `canvas-midnight`): the other three dashboard themes. Themes change `--canvas` and nothing else. `midnight` is a light blue-grey despite its name.
- **Text** (`ink`): body text and field text, 10.66:1 on `brand-paper`.
- **Secondary Text** (`ink-muted`): every secondary text, 4.58:1 on `sage-badge` and 5.44:1 on `brand-paper`. It replaces the 27 one-off greys the October 23 accessibility audit had tuned one by one.
- **Field Border** (`border-field`): input and prompt-bar borders, 4.03:1 on `surface`.
- **Hairlines** (`hairline`, `hairline-strong`): dividers and panel borders, and the stronger edge of secondary buttons, pills, cards and dashed paper rules.
- **Surfaces**: `surface` (fields, secondary buttons, widgets), `surface-paper` (panels, modal, inspector, prompt bar), `surface-chrome` (sidebar, design toolbar, paste box; `surface-chrome-glass` for the phone tab bar), `surface-sunken` (hover, chips, chat bubbles, the login mode switch's track) and `surface-warm` (the café category chip). `glass` and `glass-faint` are white overlays on painted widgets; `edge-translucent` is the widget edge on any canvas.
- **Scrim** (`scrim`): the modal backdrop, with a 4px backdrop blur.

### Status

- **Error** (`danger-ink` on `danger-surface`): error banners, inline alerts and destructive actions, 5.42:1.
- **Success** (`primary` on `sage-wash`): success banners.

### Named Rules

**The Brand Pair Rule.** The brand is two colours, `brand-forest` and `brand-paper`. The launcher icon, the splash and the favicon use nothing else (PR #127). Changing either colour means rerunning `npx tsx scripts/build/generate-brand-icons.ts`.

**The Tuned Ink Rule.** Text keeps at least 4.5:1 against every light background it can sit on, the theme canvases included. Decorative glyphs are exempt: the wordmark glyph, the empty-state glyph and category icons. On a painted widget, `widgetInk` keeps the tuned inks when the fill is lighter than `sage-badge` and otherwise switches all text to black or white, whichever contrasts more.

## Typography

**Display and Body Font:** the system Korean stack (`--font-body`: `system-ui`, Apple SD Gothic Neo, Malgun Gothic, `sans-serif`). No download, no third-party request, native metrics (Q5).
**Label/Mono Font:** `--font-receipt` (`ui-monospace`) for the receipt widget. `--font-hand` is Gowun Dodum for handwriting. `--font-serif` (AppleMyungjo, Nanum Myeongjo, Batang) is the serif widget option.

**Character:** A plain Korean sans for the app's frame, with a handwriting face kept for what the household writes and decorates in its diary.

**Gowun Dodum ships as one self-hosted file.** `app/styles/fonts/gowun-dodum-subset.woff2` is a 160 KB subset: KS X 1001's 2,350 Hangul syllables, compatibility jamo, Basic Latin, Latin-1 and common punctuation. Its SIL OFL 1.1 licence sits beside it (`GowunDodum-OFL.txt`); the licence names no Reserved Font Name, so the subset keeps the family name. `app/styles/fonts.css` declares it with `font-display: swap`. A browser fetches it only when text in `--font-hand` renders: a note widget, or a diary set to the `hand` font. The web worker does not precache it (`shellFileNames`), so offline it falls back to the system stack.

### Hierarchy

- **Brand wordmark** (`brand-wordmark`): lowercase "speely" with the BrandMark glyph. Under the 144px leaf on the wide login, and 30px beside a 32px leaf on the narrow login, where the sidebar is hidden.
- **Display** (`display`): no screen uses it since the login story left; the step stays for large figures.
- **Headline** (`headline`): every page title. 24px on phones.
- **Amount** (`amount`): the total widget's won amount, with the "원" unit at 18px weight 400. 30px at 1050px and below, 24px on phones.
- **Title** (`title`): panel and section headings. The login form heading is 24px.
- **Widget title** (`widget-title`): widget headings, in Secondary Text. 11px on phones.
- **Body** (`body`): the root size. Most running text overrides it to `body-small` (`text-sm`); captions, kickers and pills use `text-xs`, the floor.
- **Label** (`label`): the scope line inside a data widget (the widget kicker, and the receipt heading). It is untracked Korean text in `text-xs` `ink-muted`, built from the widget's own query and measure ("이번 달 · 식비 합계"), never a fixed string (Q9). The app chrome (sidebar, topbar, page headings) carries no labels (Q4).
- **Hand** (`hand`): note widgets. The dashboard's `hand` font option sets every widget in it, and the `serif` option sets them in `--font-serif`. The sidebar tagline uses the body stack.

**The type scale** (`--text-*`): 11 (`xs`), 12 (`sm`), 13 (`md`), 14 (`base`, the root), 16 (`lg`, also the phone field size), 18 (`xl`), 20 (`2xl`), 24 (`3xl`), 30 (`4xl`), 38 (`5xl`), 43 (`display`, the amount) and 80px (`glyph`, decorative stickers only). The audit's proposed 15 and 17 became 16 and 18 so phone fields keep exactly 16px.

### Named Rules

**The 11px Floor.** No text renders below 11px. Every former 7 to 10px caption, kicker, pill, tab label and calendar amount now uses `--text-xs`.

**The One Family Rule.** Chrome uses only the system Korean stack. Handwriting and serif faces appear only inside dashboard widgets and the toolbar's font specimens.

**The 16px Field Rule.** Fields render at 16px on phones and coarse-pointer devices, iPad included, so iOS does not zoom on focus. `tests/e2e/tablet-layout.spec.ts` checks it on the tablet.

## Layout

The desktop shell is a fixed left sidebar beside the main column. The main column holds a topbar, a page heading row (the title, and the page's actions) and the page body. Breakpoints:

- **1350px and wider:** the diary grid goes from 2 to 4 columns. Total, note and bar widgets span 2, and the receipt spans 2 by 2.
- **Default desktop:** a 236px sidebar, main column up to 1550px, a `space-5xl` (48px) gutter and an 83px topbar with a hairline. The diary grid has 2 columns, a 24px gap (`2xl`) and a maximum width of 1120px, centred.
- **1050px and narrower:** the sidebar shrinks to 195px and the gutter to `space-2xl` (24px). Page actions wrap under the title, and paired panels stack.
- **Shorter than 742px, wider than 700px:** the sidebar scrolls inside itself rather than clipping its last rows (742px is where its last row ends; move the breakpoint when the sidebar grows). At 500px and shorter (landscape phones) its top tightens so the five page tabs fit in the frame, with settings and logout a sidebar scroll away.
- **700px and narrower (phones):** the sidebar becomes a 72px bottom tab bar, plus the bottom safe area, with five icon-over-label tabs and a 12px backdrop blur. Settings and the ledger switch move to the topbar. The gutter is `space-xl` (20px), the topbar 60px, and the widget inspector becomes a bottom sheet of at most 55% of the viewport height.
- **460px and narrower:** forms and the diary grid collapse to one column.
- **Coarse pointer or 700px and narrower:** every button, summary, select and text field is at least 44px tall, buttons and summaries are at least 44px wide, and every checkbox or radio label is at least 44px tall. Desktop relies on WCAG 2.2's 24px minimum.

Tablets stay on the desktop shell. The iPad Pro 11 is 834px wide in portrait and 1194px in landscape, so it gets the sidebar, plus the coarse-pointer 44px targets and 16px fields. `tests/e2e/tablet-layout.spec.ts` checks both orientations for overflow.

Native safe areas apply on phones: `env(safe-area-inset-*)` pads the narrow login layout, the main column, the tab bar and the modal. A fixed strip in the canvas colour covers the status-bar area so scrolled content does not show through it.

Inside the page frame (below), the chat and sharing pages make `.page-body` a flex column, so the message history and the member list are what scroll (Q1).

### Binding: one screen per plain page (user rule 2, 2026-12-05)

> Minimise scrolling: only the main dashboard (with its generated components) may scroll. The login page and the other plain pages fit one screen without scrolling on phone and desktop. The "숫자 너머 우리의 일상을 기록하는 곳" frame leaves the login page; on wide (web/tablet landscape) screens the left half becomes a splash-like brand panel matching the app's splash (brand: the new leaf icon, dark green and cream, from PR #127 / app/design/brand/), the login form on the right; on phones the login is a single screen.

**The page frame (Q1).** Every page except the dashboard is framed: the main column is fixed to the visible height (`--visible-height`, which follows the on-screen keyboard), and the topbar, banners and page heading stay put while `.page-body` scrolls inside it. Only in a zoom-sized frame (`max-height: 300px`; 400% zoom is 320x256) does `.page-body` keep a 120px floor and the column itself scroll to reach it; landscape phones and a portrait phone with the keyboard open keep the plain frame. The document itself never scrolls. A list that grows with the ledger scrolls inside `.page-body` (or a child it makes the scroller, such as a month's rows under sticky day headers). The dashboard alone scrolls the page. `tests/e2e/app-shell.spec.ts` checks this at 390x844, 1024x768 and 1440x900, and that neither the document nor the column scrolls at 844x390 (landscape phone) and 390x380 (keyboard open).

**Settings (Q7).** 설정 is an index of grouped rows (계정, 가계부, 개인정보; `app/account/SettingsIndex.tsx`), each opening one sub-screen; 계정 탈퇴 sits last in its own `danger-edge` row. Email verification is listed only when the server can send mail, and 문자·앱 알림 가져오기 only in the Android app. A sub-screen's heading is a back chevron ("설정 목록으로 돌아가기") before 설정; each sub-screen is a history entry, so the browser's and Android's back return to the index too. A long list (categories, rules) scrolls inside its panel. The pattern consent and the deletion notice are one `Disclosure` line each. `tests/e2e/settings-layout.spec.ts` checks the index and every web sub-screen at 390x844 and 1440x900. **Known gap:** the Android-only capture sub-screen still scrolls inside the page body.

### Named Rules

**The 44 Rule.** On a coarse pointer or at 700px and narrower, every control is at least 44px tall, and every button at least 44px wide. On desktop, nothing scrolls sideways at 640px or 320px wide (200% and 400% zoom of 1280px). `tests/e2e/accessibility.spec.ts` checks both.

## Elevation & Depth

The system is flat. Depth comes from tonal layering: cream canvas, near-white panels and a hairline border. Resting surfaces carry shadows at 1 to 5% alpha, which read as no shadow at all: `--shadow-soft` (widgets, the prompt bar and the selected login tab). Only layers that float over content cast a visible shadow.

### Shadow Vocabulary

- **Raised** (`--shadow-raised`): the fixed widget inspector and the table-import category progress bar while it sticks to the top.
- **Modal** (`--shadow-modal`): dialogs, above the blurred `scrim`.

### Named Rules

**The Float-Only Shadow Rule.** A visible shadow means the layer floats over scrolling content. Resting cards and panels stay flat.

## Shapes

Corners are soft and small, on five steps (`--radius-*`): controls, banners and chips 8px (`sm`), cards, panels and the inspector 12px (`md`), the modal 18px (`lg`), pills fully round (`pill`), and avatars, dots and the gauge circles (`round`). The note widget alone is nearly square (`paper`, 2px), with a tape strip across its top edge.

Borders are 1px hairlines. Dashed borders in `hairline-strong` mark paper and drop zones: the receipt's rules and the file picker.

Rotation is part of the form language. Each widget stores a rotation from -8 to 8 degrees, and the template note starts at -2. The brand mark is the leaf from `app/design/brand/leaf.svg`, the same file the app icons and splashes are generated from; `BrandMark` paints it as a CSS mask in `currentColor`.

Spacing (`--space-*`) runs 2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64 and 80px. Larger offsets (sidebar widths, safe-area paddings) stay layout literals.

## Components

Components are styled by hand-written class names in `app/styles/`, one file per area.

**Form primitives** (`base.css`): a label wrapping a checkbox or radio lays out as a row; `fieldset` and `legend` are reset everywhere; an unclassed text button (no class, no `aria-label`) gets the secondary look, so actions such as "표 구조 확인" and "디자인 기기에 보관" no longer render as plain text. Icon-only buttons carry an `aria-label` and stay bare.

There is no component library. Icons come from `lucide-react`: 17px in buttons, 19px in navigation, 14 to 16px inline.

### Buttons

Compact, with no pill shapes.

- **Shape:** gently rounded (`sm`).
- **Primary:** `button-primary`. Text and an optional trailing or leading icon, 8px apart, never wrapping. `space-md` padding on every side and `text-xs` on phones.
- **Hover / Focus:** hover swaps the fill instantly (`button-primary-hover`, `button-secondary-hover`). Focus shows a 3px solid `primary` outline 3px outside the control. Disabled drops to 45% opacity.
- **Secondary:** `button-secondary`, `surface` with a `hairline-strong` edge. Unclassed text buttons take the same look.
- **Text button:** full-width `text-sm` in `ink-leaf`, no fill. It holds the login's password-recovery link and recovery's way back.
- **Icon button:** the prompt bar's send button (`sage-wash`, `sm` radius) and the widget tools (`glass`, `sm` radius). On phones and coarse pointers the tools leave the widget corner and sit in a row above the widget content.

### Chips

- **Style:** `chip-category` labels a transaction's category; phones keep it for screen readers only, since the category icon carries it. Status pills (the topbar's ledger and offline chips) are `text-xs` tracked text in a `pill`-radius `hairline-strong` outline, led by a 14px icon.
- **State:** chips do not toggle. The sidebar's pending-review count is a `sage-badge` capsule.

### Cards / Containers

- **Corner Style:** `md` for widgets, previews and panels.
- **Background:** `surface-paper` for page panels. A widget takes its stored fill (`widget`, `widget-note`).
- **Shadow Strategy:** flat (see Elevation & Depth).
- **Border:** 1px `hairline` on panels. Widgets use `edge-translucent`, olive at 6% alpha.
- **Internal Padding:** `space-3xl` on panels, `space-xl` by `space-lg` on phones. Widgets `space-2xl` by `space-3xl`, `space-2xl` at 1050px and below, and `space-xl` by `space-lg` on phones.

### Inputs / Fields

- **Style:** `input`, with a 1px `border-field` stroke and `sm` corners. The label sits above the field in `text-sm` `ink-muted`, `space-sm` away, with `space-lg` above and below the pair. A label wrapping a checkbox or radio is a row instead.
- **Focus:** the same 3px `primary` ring as buttons.
- **Error / Disabled:** errors appear as a `banner-error` block under the fields, not on the field itself.
- **Prompt bar:** the chat and design-request input. A `surface-paper` bar with a `border-field` stroke and `md` corners. It holds a borderless input and an icon send button.
- **Toggles:** native checkboxes at 20px in the app-wide `primary` accent-color, in rows split by hairlines.

### Navigation

- **Sidebar:** `nav-sidebar` holds the wordmark, the ledger select, five page buttons, a handwriting tagline, settings, logout and the user's initial in a `round` `sage-wash` disc beside their name. No Latin label. Page buttons are `text-sm` `ink-muted` with a 19px icon. The active one is `nav-item-active` at weight 600.
- **Tab bar (phones):** `nav-tab-bar`, five equal tabs with the icon over an 11px label. The active tab drops the fill and keeps the `primary` colour and weight 600.
- **Import entry tiles:** the import dialog's two entry modes (붙여넣기 · 파일, 직접 기록), icon-led `md` tiles; the active one takes `sage-wash` with a `primary` edge. A source import shows numbered steps under them: 입력 then 확인 for a read, and 입력, 열, 행, 점검, 확인 for a table. On phones the dialog is full-screen and its primary action is pinned to the bottom; elsewhere it fits 90% of the viewport.
- **Import review steps:** one step per view, with 이전 and the primary action pinned in the step's footer. A blocked 다음 stays focusable and names its reason under it. Only a long list (the table's rows, the read drafts, the duplicates) scrolls, inside its own region; the frame never does. On the read drafts the tools (한 번에 바꾸기, 읽지 않은 줄, the category agreement) scroll with the rows, so opening them never shrinks the list, and an open row's summary sticks to the top of the list while its fields scroll. The header total counts only won amounts that would save; the rest (no amount, an invalid one, another currency) are flagged beside it (합계 제외 N건), and a missing amount's field stays empty with 입력 필요, never 0. The file picker and 표 구조 확인 share a row whenever both fit (they wrap on a portrait phone). On a landscape phone (500px and shorter) the sheet takes the screen, the paste box gives up height first, and the two actions share a row. Table columns show three sample rows as the chosen columns read them. Read drafts are compact read-only rows (merchant, date · category · issuer, amount) that open in place to edit; a row with a problem or something to look at (no date, an inferred year, a repeated line) starts open. Duplicate review compares the two records in a table, a dot marking each difference, and the choice is two cards. Amounts are typed freely and grouped by thousands when the field loses focus.
- **Topbar:** the date, then on the right the ledger chip: the ledger's own name (the server's group name, "나의 가계부" by default) behind a person icon, or a people icon and the member count ("2명") once someone else writes in it. "나의" names what belongs to one account (나의 다이어리, 나의 분류 규칙); the ledger is called only by its own name. Phones drop the chip, since their ledger select already names it. An amber "오프라인" chip (`warning-*`) joins it whenever the browser has no connection.
- **Transaction lists:** 소비 내역 shows one Seoul month at a time: a sticky `‹ 12월 3건 ›` switcher (earlier years add the year) over sticky day headings (`7일 월요일`), newest spend first, ties by the newest record. It opens on this month, or on the latest month with spending when this month has none. 분류 확인 lists every waiting row with no month switch, under day headings that name the month (`11월 7일 토요일`). A row is a grid with fixed columns: category icon (a lucide glyph per base category in a `md` `surface-sunken` tile, a return arrow for a refund, an amber dot while unconfirmed), merchant over time · card, the people as 28px avatars (one when the card holder spent it, a dashed `?` for nobody), the category, the amount, and the row's own action (the hide switch, or 분류 확인's ✓) in a 44px last column. The avatars open a small people sheet (a bottom sheet on phones): who recorded it, and the card holder and spender, editable by the recorder. 제안대로 모두 확인 holds the rows for five seconds with 실행 취소 before anything is saved; leaving 분류 확인 or the ledger saves them at once.
- **Page heading:** the title alone, with the page's actions on the right. No eyebrow, no subtitle. "소비 가져오기" appears only on the pages a new record changes (나의 다이어리, 소비 내역, 분류 확인). On phones it becomes a 56px round `primary` button fixed above the tab bar at the right, in thumb reach, hidden while the widget inspector sheet is open.

### Diary widgets (signature component)

The dashboard is a grid of up to 24 widgets that the user or the on-device design model (its request checked by Jev) arranges. Each widget stores its kind, its width (half or full), its fill, its rotation and its query. Optionally it also stores its measure (won sum or record count), a receipt's row count, and what the receipt's bottom line sums. Every figure's label comes from that definition (Q9). The dashboard picks one of four themes and one of three fonts (`sans`, `serif`, `hand`).

- **Total:** the scope kicker ("이번 달 합계"), then the figure in `amount`.
- **Note:** handwriting in `hand` on `widget-note`, with a tape strip and `paper` corners.
- **Calendar:** a 7-column month. Today sits in a 22px `primary` disc.
- **Bars:** 7px rounded tracks on translucent white, filled in `sage`.
- **Receipt:** `receipt` type, the scope line as its heading, dashed rules, a bottom line that names what it sums ("기간 전체 N건 합계" or "위 N줄 합계") and a centred, decorative CSS barcode.
- **Gauge:** a 145px conic ring, `#78896d` on `#e6e4dc` (inline in `app/design/WidgetBody.tsx`), around a white disc that holds the figure.
- **Sticker:** one 80px glyph, centred.

In edit mode the selected widget gets a 2px `sage` outline. The inspector opens as a 265px floating panel on the right, or as a bottom sheet on phones. It holds two groups: **모양** (title, colour, width, tilt, and the text of a note or sticker) and **보여줄 소비** (period, filters, measure, receipt rows and total, budget). The tilt shows its value in degrees as it moves. Notes and stickers have no 보여줄 소비 group.

- **Edit toolbar:** theme swatches (22px discs in each theme's canvas) and font specimens ("가나다" set in each font). Both are radio groups named 테마 and 글꼴, and each option is named by its Korean name, so a screen reader announces the name. The chosen option gets a `primary` border. Then the 요소 추가 select and an icon-only close (편집 닫기).
- **Widget delete:** a trash icon in the widget tools. The widget leaves at once, and a sticky bar ("‘제목’ 삭제됨" with 되돌리기) offers it back in its old place for 8 seconds. Nothing saves until 저장.
- **Draft card:** a compact status. One line reads "이 기기에 7일간 암호화 보관해요", plus the kept draft's title. The actions follow on one row, and a confirmation adds one short line.

### Login

`app/account/AuthLayout.tsx` holds every signed-out page: sign-in and sign-up (`Auth.tsx`), password recovery and reset (`RecoveryPanel.tsx`) and the account-erasure gate. Wider than 900px it splits the screen in half. The left half (`auth-brand`) is the splash: a 144px `brand-forest` leaf above the wordmark on a `brand-paper` field, with a hairline edge. The right half is a form column of at most 400px on `surface-paper`, centred. At 900px and narrower the leaf and wordmark become one row above the form, and the page fits one screen at 390x844 (`tests/e2e/auth-layout.spec.ts` checks 390x844, 1024x768 and 1440x900).

- **Mode switch:** a segmented 로그인/가입 control (`AuthModeSwitch.tsx`), a two-tab `tablist` on `surface-sunken` with `md` corners. The selected tab is `surface` with `primary` text and `shadow-soft`. Arrow keys, Home and End move between tabs. A first visitor lands on 로그인 (Q6).
- **Form:** a heading ("다시 만나 반가워요" / "우리의 첫 페이지"), the fields, a full-width primary button, then either the "비밀번호를 잊으셨나요?" text button (로그인) or the shield-icon privacy note (가입), and a 44px "개인정보 처리방침" link under a hairline. No eyebrow, pill or greeting sentence.
- **Validation:** the form is `noValidate`. On submit, `authFieldErrors` (`domain/auth-fields.ts`) names each field's problem in Korean in a `field-error` line under it (`danger-ink`, `text-xs`), sets `aria-invalid` and `aria-describedby`, focuses the first one and sends nothing. Typing in a field clears its message. Recovery checks its email or new password the same way.

### Policy pages

`server/policy-pages/privacy.html` and `account-deletion.html` are static documents with no scripts or outside resources, so each carries its own inline styles in the app's colours. They are exempt from the one-screen rule (user, Q2): they scroll and are not collapsed. A slim sticky header holds a back chevron, the leaf (inline SVG, `brand-forest` with a canvas-coloured midrib) and "Speely", linking to `/` with the accessible name "Speely 홈으로 돌아가기". `scroll-padding-top` keeps a linked section (`/privacy#categories`) below that header. At 640px and narrower the privacy tables stack: each row becomes a card titled by its first cell, and every other cell is labelled with its column header (`data-label`); explicit ARIA table roles keep the row and cell semantics once the cells are blocks. Body text uses the system Korean stack without the never-loading "Noto Sans KR" name (Q5). The wording is pinned word for word by `tests/server/__snapshots__/policy-pages/`; a wording change updates that snapshot in the same PR.

### Sharing and chat

- **Sharing** (`app/ledger/Sharing.tsx`): under the frame's title, an action row with one primary action, 초대 코드 만들기, and joining as the secondary 초대 코드로 참여, which reveals the code field in place. Below, one panel lists each member's share of this month's spending, counted as the statistics count it (refunds negative, instalments by month), with a `sage` bar scaled to the largest share and the amount in integer won. Spending with no spender set shows as 미확인, so the rows always add up to the 이번 달 합계 beside the heading (`domain/member-spending.ts`).
- **Chat** (`app/ledger/Chat.tsx`): an empty history shows the sparkle, one question line and four suggestion chips (`pill`, `hairline-strong` outline), one per kind of answer; a chip sends its question. The history is a `role="log"` region that scrolls inside the panel and follows the newest answer. On phones the frame's page title is visually hidden; the active tab names the page.

## Do's and Don'ts

The first two rules are the user's own (2026-12-05) and override any inferred taste in this file.

### Do:

- **Do** follow rule 1, verbatim: "Visuals over sentences: the app over-explains with text, which is a UX anti-pattern; prefer visual cues (icons, state, layout, progressive disclosure) over explanatory paragraphs. Legal/privacy disclosures the code requires stay, but as short text with details behind a link or expander."
- **Do** follow rule 2, verbatim: "Minimise scrolling: only the main dashboard (with its generated components) may scroll. The login page and the other plain pages fit one screen without scrolling on phone and desktop. The "숫자 너머 우리의 일상을 기록하는 곳" frame leaves the login page; on wide (web/tablet landscape) screens the left half becomes a splash-like brand panel matching the app's splash (brand: the new leaf icon, dark green and cream, from PR #127 / app/design/brand/), the login form on the right; on phones the login is a single screen."
- **Do** show a required disclosure as one short line with the detail behind a `<details>` expander or a link. `app/design/Disclosure.tsx` is the shared form: a shield icon, the visible line (the fact the user needs), the full text one tap away; the import sheet and manual entry use it for the on-device drafts notice only. Screens that send text to Jev show no notice of it; the privacy policy explains the mechanism (user decision 2026-12-07).
- **Do** keep text at 4.5:1 or better on every light surface, the four theme canvases included, and keep field borders at 3:1 or better (The Tuned Ink Rule).
- **Do** keep 44px targets on a coarse pointer or at 700px and narrower, and 16px fields there (The 44 Rule, The 16px Field Rule).
- **Do** use `brand-forest` and `brand-paper` for every brand placement, and the leaf mark from `app/design/brand/` (The Brand Pair Rule).
- **Do** run `tests/e2e/accessibility.spec.ts` and `tests/e2e/tablet-layout.spec.ts` after a visual change. They check contrast with axe, target sizes, sideways overflow and the tablet fit.

### Don't:

- **Don't** explain a screen in paragraphs. **Known gap:** the incumbent does this widely. The capture settings (`app/native/CapturePanel.tsx`, 13 `<p>` elements), the import dialog (10), the table-import review (9) and the email-verification panel (8) explain each step in full sentences. The generated-design review explains itself in three sentences.
- **Don't** let a plain page scroll. Only the dashboard may (rule 2; see the Layout gap).
- **Don't** bring back the "숫자 너머, 우리의 일상을 기록하는 곳" frame or the story panel on the login page (rule 2).
- **Don't** drop a privacy or legal disclosure the code requires: the drafts line, the category agreement (`categoryAgreement`), and the Android auto-read consent (`AUTO_READ_DISCLOSURE`). Shorten it and put the detail behind an expander (rule 1).
- **Don't** add a dark canvas without also flipping the Android window theme's light status-bar and navigation-bar setting (`docs/features/native-system-bars.md`).
- **Don't** add a one-off hex, radius or font size. Add a token to `app/styles/tokens.css` and read it with `var()`; `tests/tooling/design-tokens.test.ts` fails on a colour or font-size literal anywhere else.
