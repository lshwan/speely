---
name: Speely
description: Shared Korean household ledger with a diary-style dashboard, for Android, iOS and PC web.
colors:
  brand-forest: '#48543b'
  brand-cream: '#f7f4ee'
  primary: '#4c6041'
  primary-deep: '#3c4f32'
  moss-ink: '#4e643d'
  sage: '#9eaf8e'
  sage-wash: '#e9efdf'
  sage-tint: '#f0f2e9'
  sage-badge: '#dbe5cd'
  ink: '#343a30'
  muted-ink: '#62655a'
  field-border: '#7e8163'
  hairline: '#e5e5da'
  white: '#ffffff'
  panel: '#fffefb'
  paper-white: '#fffdf8'
  sidebar: '#fbfcf6'
  story-panel: '#ececde'
  canvas-peach: '#fff1ed'
  canvas-sage: '#edf1e8'
  canvas-midnight: '#e3e7eb'
  widget-total: '#f0e9db'
  widget-note: '#f4e5b4'
  widget-bars: '#e7eee5'
  note-ink: '#6e633a'
  error-ink: '#974f37'
  error-surface: '#fff0eb'
  success-ink: '#556a3e'
  success-surface: '#e9f0df'
  scrim: '#222a2455'
typography:
  brand-wordmark:
    fontFamily: "'Noto Sans KR', sans-serif"
    fontSize: 38px
    fontWeight: 800
    letterSpacing: -2px
  display:
    fontFamily: "'Noto Sans KR', sans-serif"
    fontSize: 49px
    fontWeight: 500
    lineHeight: 1.5
  headline:
    fontFamily: "'Noto Sans KR', sans-serif"
    fontSize: 30px
    fontWeight: 700
    letterSpacing: -1.2px
  amount:
    fontFamily: "'Noto Sans KR', sans-serif"
    fontSize: 43px
    fontWeight: 600
    letterSpacing: -1.7px
  title:
    fontFamily: "'Noto Sans KR', sans-serif"
    fontSize: 17px
    fontWeight: 700
    letterSpacing: -0.5px
  widget-title:
    fontFamily: "'Noto Sans KR', sans-serif"
    fontSize: 13px
    fontWeight: 600
  body:
    fontFamily: "'Noto Sans KR', sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.8
  body-small:
    fontFamily: "'Noto Sans KR', sans-serif"
    fontSize: 12px
    fontWeight: 400
  button:
    fontFamily: "'Noto Sans KR', sans-serif"
    fontSize: 12px
    fontWeight: 600
  label:
    fontFamily: "'Noto Sans KR', sans-serif"
    fontSize: 10px
    fontWeight: 600
    letterSpacing: 2px
  hand:
    fontFamily: "'Gowun Dodum', sans-serif"
    fontSize: 20px
    fontWeight: 400
    lineHeight: 1.9
  receipt:
    fontFamily: "monospace, 'Noto Sans KR', sans-serif"
    fontSize: 12px
    fontWeight: 400
rounded:
  paper: 2px
  banner: 8px
  field: 9px
  button: 10px
  card: 12px
  panel: 14px
  modal: 18px
  pill: 30px
  full: 50%
spacing:
  gap: 8px
  control: 12px
  section: 24px
  panel: 28px
  gutter: 48px
  gutter-phone: 18px
components:
  button-primary:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.white}'
    typography: '{typography.button}'
    rounded: '{rounded.button}'
    padding: 12px 19px
  button-primary-hover:
    backgroundColor: '{colors.primary-deep}'
  button-secondary:
    backgroundColor: '{colors.white}'
    textColor: '{colors.ink}'
    typography: '{typography.button}'
    rounded: '{rounded.button}'
    padding: 12px 19px
  button-secondary-hover:
    backgroundColor: '{colors.sage-tint}'
  input:
    backgroundColor: '{colors.white}'
    textColor: '{colors.ink}'
    rounded: '{rounded.field}'
    padding: '{spacing.control}'
  panel:
    backgroundColor: '{colors.panel}'
    rounded: '{rounded.panel}'
    padding: '{spacing.panel}'
  widget:
    backgroundColor: '{colors.white}'
    rounded: '{rounded.card}'
    padding: 27px 30px
  widget-note:
    backgroundColor: '{colors.widget-note}'
    textColor: '{colors.note-ink}'
    typography: '{typography.hand}'
    rounded: '{rounded.paper}'
  modal:
    backgroundColor: '#fffdf7'
    rounded: '{rounded.modal}'
    padding: 30px
    width: 650px
  nav-sidebar:
    backgroundColor: '{colors.sidebar}'
    width: 236px
    padding: 30px 22px
  nav-item-active:
    backgroundColor: '{colors.sage-wash}'
    textColor: '{colors.moss-ink}'
    rounded: '{rounded.field}'
    padding: 14px
  nav-tab-bar:
    backgroundColor: '#fbfcf6f5'
    height: 72px
  chip-category:
    backgroundColor: '#f2f3eb'
    textColor: '#606555'
    rounded: 6px
    padding: 5px 9px
  banner-error:
    backgroundColor: '{colors.error-surface}'
    textColor: '{colors.error-ink}'
    rounded: '{rounded.banner}'
    padding: 12px 16px
  banner-success:
    backgroundColor: '{colors.success-surface}'
    textColor: '{colors.success-ink}'
    rounded: '{rounded.banner}'
    padding: 12px 16px
---

# Design System: Speely

This file records the incumbent system as it ships today, plus the user's binding rules of 2026-12-05. Lines tagged (inferred) were read from the screens' code, their copy and the brand assets, and still need the user's confirmation. Everything else traces to the file it names, or to the brand files PR #127 added (`app/design/brand/`, `scripts/build/brand-icons.ts`).

**There is no token layer.** Every value above is hard-coded. The widget default fills live in `domain/templates.ts`, and everything else in one minified stylesheet, `app/style.css`. It holds 121 distinct hex literals, 28 font sizes and 15 corner radii, and most of them appear once. The frontmatter names the values that recur or carry a role. The prose names the near-duplicate families around them. The only custom property is `--canvas`, the theme background. `var(--paper, #fff)` and `var(--accent, #56704b)` read properties that nothing defines, so their fallbacks always apply.

## Overview

**Creative North Star: "The Shared Paper Diary"** (inferred)

Speely looks like a stationery diary that a household keeps together (inferred). Warm cream paper carries muted olive and sage greens. The dashboard is made of paper objects: a taped sticky note in a handwriting face, a receipt with a dashed rule and a CSS barcode, a month calendar, a gauge and stickers. Widgets can tilt up to 8 degrees either way. The chrome around them stays quiet: hairline borders, near-invisible shadows and small type (inferred).

Density is low on desktop and tight on phones (inferred). The phone layout keeps every section but shrinks the type, down to 7px on some captions. The system is light only. All four dashboard themes are light canvases, and the Android window theme requests dark status-bar icons for that reason (`docs/features/native-system-bars.md`).

The user's two rules of 2026-12-05 bind this system above any inferred taste. Visuals carry meaning before sentences do (rule 1). Plain pages fit one screen, and only the dashboard scrolls (rule 2). Both appear in full under Layout, Components and Do's and Don'ts.

**Key Characteristics:**

- Cream canvas (`brand-cream`) with forest and moss greens for actions and the brand.
- Paper and stationery metaphors on the dashboard: tape, notes, receipts, rotation.
- One sans family for chrome, with handwriting and serif faces only inside widgets and the sidebar tagline.
- Flat surfaces with hairline borders. Visible shadows only on floating layers.
- Fixed left sidebar on desktop and tablet. Bottom tab bar on phones.
- No motion. Hover and state changes swap colours instantly.

## Colors

A low-chroma palette of olive, moss and sage greens on warm cream paper, with greige text (inferred). The descriptive names below are inferred. The hex values in the frontmatter are measured from code.

### Primary

- **Brand Forest** (`brand-forest`): the wordmark colour and the brand's dark green. PR #127 made it the launcher-icon tile, the favicon tile and the splash mark (`brandColors.ink` in `scripts/build/brand-icons.ts`, `ic_launcher_background` in `brand_colors.xml`). It reaches 7.34:1 on `brand-cream`.
- **Moss** (`primary`): primary buttons, the 3px focus ring, and checkbox accents. White text on it reaches 6.87:1. Hover deepens it to **Deep Moss** (`primary-deep`).
- **Moss Ink** (`moss-ink`): the active sidebar item's label. Near-duplicates hold the same role elsewhere: `#536945` (active tab), `#58694a` (avatar initial), `#5c684a` (loading wordmark).

### Secondary

- **Sage** (`sage`): bar-chart fill. Its family has seven one-off members, all mid-to-deep green accents: `#8c9f73` (status dot), `#90a679` (selected-widget outline), `#849b6c` (active-tab underline), `#71875b` (toggle accent), `#5f7150` (calendar today disc), `#99a682` and `#a6b28e` (decorative glyphs).
- **Sage Wash, Sage Tint and Sage Badge** (`sage-wash`, `sage-tint`, `sage-badge`): selected, hover and badge surfaces. `sage-badge` is the darkest light surface in the system. `domain/widget-ink.ts` measures widget backgrounds against it.

### Tertiary

- **Note Yellow, Ledger Beige and Mint Paper** (`widget-note`, `widget-total`, `widget-bars`): the default fills of the generated dashboard's note, total and bar widgets (`domain/templates.ts`). Widgets default to `white`. Users and the on-device design model (its request checked by Jev) can set any `#rrggbb` fill.
- **Note Ink** (`note-ink`): the brown handwriting colour on notes.
- Stationery accents, decorative only: tape `#e5c79488` and `#fbf4d588`, sticker `#c5cba6`.

### Neutral

- **Brand Cream** (`brand-cream`): the root background, the default `paper` theme canvas, and `<meta name="theme-color">`. PR #127 made it the splash background and the favicon mark (`brandColors.paper`).
- **Theme canvases** (`canvas-peach`, `canvas-sage`, `canvas-midnight`): the other three dashboard themes. Themes change `--canvas` and nothing else. `midnight` is a light blue-grey despite its name.
- **Ink** (`ink`): body text and field text, 10.66:1 on `brand-cream`.
- **Muted Ink** (`muted-ink`): secondary text, 5.42:1 on `brand-cream`. The stylesheet holds 27 distinct greys between `#5d6752` and `#646556` for this one role, most used once. The October 23 accessibility audit darkened each to at least 4.5:1 on every light surface it can land on.
- **Field Border** (`field-border`): input and prompt-bar borders, 4.03:1 on `white`.
- **Hairline** (`hairline`): panel borders and dividers. Borders use 23 distinct light colours between `#cfd6bf` and `#eeeee5`.
- **Surfaces** (`white`, `panel`, `paper-white`, `sidebar`, `story-panel`): fields and secondary buttons, panels, the prompt bar, the sidebar, and the login story panel. The modal (`#fffdf7`), the inspector (`#fffef9`) and the design toolbar (`#fdfef8`) add more near-whites.
- **Scrim** (`scrim`): the modal backdrop, with a 4px backdrop blur.

### Status

- **Clay on Blush** (`error-ink` on `error-surface`): error banners and inline alerts, 5.42:1.
- **Moss on Sage** (`success-ink` on `success-surface`): success banners, 5.12:1.

### Named Rules

**The Brand Pair Rule.** The brand is two colours, `brand-forest` and `brand-cream`. The launcher icon, the splash and the favicon use nothing else (PR #127). Changing either colour means rerunning `npx tsx scripts/build/generate-brand-icons.ts`.

**The Tuned Ink Rule.** Text keeps at least 4.5:1 against every light background it can sit on, the theme canvases included. Decorative glyphs are exempt: the wordmark glyph, the empty-state glyph, category icons and the login paper sample. On a painted widget, `widgetInk` keeps the tuned greys when the fill is lighter than `sage-badge` and otherwise switches all text to black or white, whichever contrasts more.

## Typography

**Display Font:** Noto Sans KR (with `sans-serif`)
**Body Font:** Noto Sans KR (with `sans-serif`)
**Label/Mono Font:** `monospace` for the receipt widget. Gowun Dodum (with `sans-serif`) for handwriting. Georgia for the serif widget option.

**Character:** A plain Korean sans for all chrome, set small and soft, with a rounded handwriting face kept for diary content (inferred).

**Known gap.** No font files ship. The stylesheet names Noto Sans KR and Gowun Dodum, but no `@font-face` rule, font package or stylesheet link loads them. Each device renders its own fallback sans unless the face is installed. The handwriting look therefore depends on the device.

### Hierarchy

- **Brand wordmark** (`brand-wordmark`): lowercase "speely" with the BrandMark glyph. 30px on the phone login, where the sidebar is hidden.
- **Display** (`display`): the login story headline. 40px at 1050px and below, 30px on phones.
- **Headline** (`headline`): every page title. 24px on phones.
- **Amount** (`amount`): the total widget's won amount, with the "원" unit at 18px weight 400. 34px at 1050px and below, 27px on phones.
- **Title** (`title`): panel and section headings. The login form heading is 26px.
- **Widget title** (`widget-title`): widget headings, in muted ink. 11px on phones.
- **Body** (`body`): the root size. Most running text overrides it to `body-small`, the commonest size in the stylesheet (27 declarations).
- **Label** (`label`): Latin uppercase eyebrows such as "MY SPENDING DIARY". The workspace label, widget kickers and the receipt heading use a similar tracked style at 9px.
- **Hand** (`hand`): note widgets, the calendar's month caption and the sidebar tagline (12 and 13px there). The dashboard's `hand` font option sets every widget in it, and the `serif` option sets them in Georgia.

Sizes below 10px are common: 9px captions, 8px on phone pills and footnotes, and 7px for the receipt footer and the phone widget kicker.

### Named Rules

**The One Family Rule.** Chrome uses only the Noto Sans KR stack. Handwriting and serif faces appear only inside dashboard widgets and the sidebar tagline.

**The 16px Field Rule.** Fields render at 16px on phones and coarse-pointer devices, iPad included, so iOS does not zoom on focus. `tests/e2e/tablet-layout.spec.ts` checks it on the tablet.

## Layout

The desktop shell is a fixed left sidebar beside a scrolling main column. The main column holds a topbar, a page heading row and the page body. Breakpoints:

- **1350px and wider:** the diary grid goes from 2 to 4 columns. Total, note and bar widgets span 2, and the receipt spans 2 by 2. The page gutter grows to 55px.
- **Default desktop:** a 236px sidebar, main column up to 1550px, a 48px gutter (`gutter`) and an 83px topbar with a hairline. The diary grid has 2 columns, a 24px gap (`section`) and a maximum width of 1120px, centred.
- **1050px and narrower:** the sidebar shrinks to 195px and the gutter to 25px. Page actions wrap under the title, and paired panels stack.
- **700px and narrower (phones):** the sidebar becomes a 72px bottom tab bar, plus the bottom safe area, with five icon-over-label tabs and a 12px backdrop blur. Settings and the ledger switch move to the topbar. The gutter is 18px (`gutter-phone`), the topbar 60px, and the widget inspector becomes a bottom sheet of at most 55% of the viewport height.
- **460px and narrower:** forms and the diary grid collapse to one column.
- **Coarse pointer or 700px and narrower:** every button, summary, select and text field is at least 44px tall, buttons and summaries are at least 44px wide, and every checkbox or radio label is at least 44px tall. Desktop relies on WCAG 2.2's 24px minimum.

Tablets stay on the desktop shell. The iPad Pro 11 is 834px wide in portrait and 1194px in landscape, so it gets the sidebar, plus the coarse-pointer 44px targets and 16px fields. `tests/e2e/tablet-layout.spec.ts` checks both orientations for overflow.

Native safe areas apply on phones: `env(safe-area-inset-*)` pads the login layout, the main column, the tab bar and the modal. A fixed strip in the canvas colour covers the status-bar area so scrolled content does not show through it.

On phones the chat page already works without page scroll. The main column is fixed to the visible height, and only the message list scrolls inside it.

### Binding: one screen per plain page (user rule 2, 2026-12-05)

> Minimise scrolling: only the main dashboard (with its generated components) may scroll. The login page and the other plain pages fit one screen without scrolling on phone and desktop. The "숫자 너머 우리의 일상을 기록하는 곳" frame leaves the login page; on wide (web/tablet landscape) screens the left half becomes a splash-like brand panel matching the app's splash (brand: the new leaf icon, dark green and cream, from PR #127 / app/design/brand/), the login form on the right; on phones the login is a single screen.

**Known gap.** No page except the phone chat page caps its height, so content longer than the viewport scrolls the whole page. The settings page stacks the account, account-deletion, email, password, capture, group-category, rules and consent panels. The transactions, review and sharing pages grow with the ledger. The login layout sets `min-height: 100vh` with no cap, and on phones it stacks the story block above the form, so nothing holds it to one screen. How a list that grows with data fits one screen (paging, or an inner scroll region like the phone chat page) is open for the redesign.

### Named Rules

**The 44 Rule.** On a coarse pointer or at 700px and narrower, every control is at least 44px tall, and every button at least 44px wide. On desktop, nothing scrolls sideways at 640px or 320px wide (200% and 400% zoom of 1280px). `tests/e2e/accessibility.spec.ts` checks both.

## Elevation & Depth

The system is flat. Depth comes from tonal layering: cream canvas, near-white panels and a hairline border. Resting surfaces carry shadows at 1 to 5% alpha, which read as no shadow at all: the widget `0 3px 5px #3b453607`, the prompt bar `0 3px 7px #41473003` and the login paper sample `0 10px 25px #4553390d`. Only layers that float over content cast a visible shadow.

### Shadow Vocabulary

- **Inspector** (`box-shadow: 0 12px 35px #37402d22`): the fixed widget-property panel.
- **Modal** (`box-shadow: 0 25px 80px #14251122`): dialogs, above the blurred `scrim`.
- **Sticky progress** (`box-shadow: 0 3px 10px #0002`): the table-import category progress bar while it sticks to the top.

### Named Rules

**The Float-Only Shadow Rule.** A visible shadow means the layer floats over scrolling content. Resting cards and panels stay flat.

## Shapes

Corners are soft and small. Controls use 8 to 10px (`banner`, `field`, `button`), cards 12px (`card`), panels and the inspector 14px (`panel`), and the modal 18px (`modal`). Pills are 30px and avatars, dots and the gauge are circles (`full`). The note widget alone is nearly square (`paper`, 2px), with a tape strip across its top edge.

Borders are 1px hairlines. Dashed borders mark paper and drop zones: the receipt's rules (`#d9d9cd`) and the file picker (`#cfd6bf`).

Rotation is part of the form language. Each widget stores a rotation from -8 to 8 degrees, the template note starts at -2, and the login paper sample, its tape and the wordmark glyph are tilted.

**Known gap.** Corner radii have no scale: 15 distinct values, with 7, 8, 9, 10 and 11px all in use for controls.

## Components

Components are styled by hand-written class names in `app/style.css`. There is no component library. Icons come from `lucide-react`: 17px in buttons, 19px in navigation, 14 to 16px inline.

### Buttons

Quiet, compact and pill-free (inferred).

- **Shape:** gently rounded (`button`).
- **Primary:** `button-primary`. Text and an optional trailing or leading icon, 8px apart, never wrapping. 10px by 12px padding and 11px text on phones.
- **Hover / Focus:** hover swaps the fill instantly (`button-primary-hover`, `button-secondary-hover`). Focus shows a 3px solid `primary` outline 3px outside the control. Disabled drops to 45% opacity.
- **Secondary:** `button-secondary`, white with a `#dfe1d5` hairline.
- **Text button:** full-width 12px text in `#5d6752`, no fill. It holds the login's mode switch and password-recovery links.
- **Icon button:** the prompt bar's send button (`#e9edde`, 7px radius) and the widget tools (translucent white, 5px radius). On phones and coarse pointers the tools leave the widget corner and sit in a row above the widget content.

### Chips

- **Style:** `chip-category` labels a transaction's category, and phones hide it. Status pills ("PRIVATE BETA", "우리만의 가계부") are 10px tracked text in a `pill`-radius hairline outline, sometimes led by a 5px sage dot.
- **State:** chips do not toggle. The sidebar's pending-review count is a `sage-badge` capsule.

### Cards / Containers

- **Corner Style:** `card` for widgets and previews, `panel` for panels.
- **Background:** `panel` for page panels. A widget takes its stored fill (`widget`, `widget-note`).
- **Shadow Strategy:** flat (see Elevation & Depth).
- **Border:** 1px `hairline` on panels. Widgets use `#535b3910`, olive at 6% alpha.
- **Internal Padding:** `panel` (28px), 20 by 16px on phones. Widgets 27 by 30px, 22px at 1050px and below, and 18 by 16px on phones.

### Inputs / Fields

- **Style:** `input`, with a 1px `field-border` stroke. The label sits above the field in 12px muted ink, 8px away, with 16px above and below the pair.
- **Focus:** the same 3px `primary` ring as buttons.
- **Error / Disabled:** errors appear as a `banner-error` block under the fields, not on the field itself.
- **Prompt bar:** the chat and design-request input. A `paper-white` bar with a `field-border` stroke and an 11px radius. It holds a borderless input and an icon send button.
- **Toggles:** native checkboxes at 20px with a `#71875b` accent, in rows split by hairlines.

### Navigation

- **Sidebar:** `nav-sidebar` holds the wordmark, an "OUR LITTLE SPACE" label, a ledger select, five page buttons, a handwriting tagline, settings, logout and the user's initial in a `full` disc. Page buttons are 12px muted ink with a 19px icon. The active one is `nav-item-active` at weight 600.
- **Tab bar (phones):** `nav-tab-bar`, five equal tabs with the icon over a 9px label. The active tab drops the fill and keeps the `moss-ink` colour and weight 600.
- **Tabs:** the import dialog's source tabs. 12px text over a 2px underline that turns `#849b6c` when active.

### Diary widgets (signature component)

The dashboard is a grid of up to 24 widgets that the user or the on-device design model (its request checked by Jev) arranges. Each widget stores its kind, its width (half or full), its fill, its rotation and its query. The dashboard picks one of four themes and one of three fonts (`sans`, `serif`, `hand`).

- **Total:** a tracked "TOTAL SPENT" kicker, then the sum in `amount`.
- **Note:** handwriting in `hand` on `widget-note`, with a tape strip and `paper` corners.
- **Calendar:** a 7-column month. Today sits in a 22px `#5f7150` disc.
- **Bars:** 7px rounded tracks on translucent white, filled in `sage`.
- **Receipt:** `receipt` type, dashed rules, a centred CSS barcode and a 7px footer.
- **Gauge:** a 145px conic ring, `#78896d` on `#e6e4dc` (inline in `app/design/WidgetBody.tsx`), around a white disc that holds the figure.
- **Sticker:** one 80px glyph, centred.

In edit mode the selected widget gets a 2px `#90a679` outline. The inspector opens as a 265px floating panel on the right, or as a bottom sheet on phones.

### Login

Today, `app/account/Auth.tsx` splits the screen 1.15 to 1. The left `auth-story` panel (on `story-panel`) holds the wordmark, the "SPEND WELL. REMEMBER MORE." eyebrow, the `display` headline "숫자 너머, 우리의 일상을 기록하는 곳.", a two-line paragraph and a tilted "DEAR DIARY" paper sample with tape and a flower sticker. The right column is a 420px form. It holds a "PRIVATE BETA" pill, a greeting heading and sentence, the fields, a full-width primary button, two text buttons, a shield-icon privacy note and a 44px "개인정보 처리방침" link (`policy-link`) to the privacy policy. On phones the story block shrinks to the wordmark and headline above the form.

**Binding (user rule 2).** The 숫자 너머 frame leaves the login page. On wide screens (web, tablet landscape) the left half becomes a splash-like brand panel that matches the app splash, with the form on the right. The brand panel uses the leaf mark (`app/design/brand/leaf.svg`, PR #127) in `brand-forest` and `brand-cream`. PR #127's splash puts a `brand-forest` leaf at the centre of a `brand-cream` field. On Android 12 and later, the system splash shows the launcher icon, a cream leaf on forest, on the same cream field. On phones the login is a single screen with no scrolling.

**Known gap.** The story panel, its headline, the paper sample and the greeting sentence are what rule 2 removes. The in-app wordmark glyph (`app/design/BrandMark.tsx`) is still the eight-ray spark, not the leaf. PR #127 changed only the icons, splashes and favicon.

## Do's and Don'ts

The first two rules are the user's own (2026-12-05) and override any inferred taste in this file.

### Do:

- **Do** follow rule 1, verbatim: "Visuals over sentences: the app over-explains with text, which is a UX anti-pattern; prefer visual cues (icons, state, layout, progressive disclosure) over explanatory paragraphs. Legal/privacy disclosures the code requires stay, but as short text with details behind a link or expander."
- **Do** follow rule 2, verbatim: "Minimise scrolling: only the main dashboard (with its generated components) may scroll. The login page and the other plain pages fit one screen without scrolling on phone and desktop. The "숫자 너머 우리의 일상을 기록하는 곳" frame leaves the login page; on wide (web/tablet landscape) screens the left half becomes a splash-like brand panel matching the app's splash (brand: the new leaf icon, dark green and cream, from PR #127 / app/design/brand/), the login form on the right; on phones the login is a single screen."
- **Do** show a required disclosure as one short line with the detail behind a `<details>` expander or a link. The generated-design review and the import preview already use `<details>`.
- **Do** keep text at 4.5:1 or better on every light surface, the four theme canvases included, and keep field borders at 3:1 or better (The Tuned Ink Rule).
- **Do** keep 44px targets on a coarse pointer or at 700px and narrower, and 16px fields there (The 44 Rule, The 16px Field Rule).
- **Do** use `brand-forest` and `brand-cream` for every brand placement, and the leaf mark from `app/design/brand/` (The Brand Pair Rule).
- **Do** run `tests/e2e/accessibility.spec.ts` and `tests/e2e/tablet-layout.spec.ts` after a visual change. They check contrast with axe, target sizes, sideways overflow and the tablet fit.

### Don't:

- **Don't** explain a screen in paragraphs. **Known gap:** the incumbent does this widely. The capture settings (`app/native/CapturePanel.tsx`, 13 `<p>` elements), the import dialog (10), the table-import review (9) and the email-verification panel (8) explain each step in full sentences. Every page heading has a subtitle sentence, and the generated-design review explains itself in three sentences.
- **Don't** let a plain page scroll. Only the dashboard may (rule 2; see the Layout gap).
- **Don't** bring back the "숫자 너머, 우리의 일상을 기록하는 곳" frame or the story panel on the login page (rule 2).
- **Don't** drop a privacy or legal disclosure the code requires: the Jev disclosure on each screen that sends text, `categoryDisclosure`, and the Android auto-read consent (`AUTO_READ_DISCLOSURE`). Shorten it and put the detail behind an expander (rule 1).
- **Don't** add a dark canvas without also flipping the Android window theme's light status-bar and navigation-bar setting (`docs/features/native-system-bars.md`).
- **Don't** add another one-off hex, radius or font size. The coming audit decides the token layer, and each new literal adds to the 121 already in the stylesheet.
