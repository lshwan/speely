# Product

<!-- impeccable:product-schema 1 -->

Written from the repository (`docs/status/mvp-plan.md`, the screens under
`app/`, `.claude/rules/coding-style.md`) and the user's design rules of
2026-12-05, not from an interview. Lines marked (inferred) are readings of
that evidence the user has not confirmed.

## Platform

web

One React web app. Capacitor 7 shells it as the Android and iOS apps; the same
build serves PC web. Phones, foldables, iPad (portrait and landscape) and
desktop browsers all render it.

## Users

Korean adults who pay mostly by card and keep a household ledger together
with people they invite: a partner or family (inferred from "shared household
ledger" and the invitation flow). They open it on a phone right after
spending, and on a PC or tablet to review a month.

## Product Purpose

Speely is a card-spending ledger for Korean households, shared with invited
people. Three jobs:

1. Bring card spending in with little effort (Android SMS and finance-app
   notifications, statement files, pasted tables, manual entry) and categorise
   it the user's way.
2. Share the spending with the people invited to the ledger.
3. Build and save a personal diary-style dashboard, in natural language and by
   direct editing.

Success: a household sees exact shared totals without retyping anything, and
trusts what it sees.

## Positioning

A ledger that reads like a shared diary rather than a bank statement, and that
never invents a number: amounts, dates and items come only from the source
text or the user, and sums are computed by code, never by a model (inferred
framing of the plan's accuracy rules).

## Operating Context

- Input paths: Android SMS and notification capture (permission-based),
  statement upload and table paste on iOS and web, manual entry for cash.
- A confirmation inbox ("확인함") where AI-suggested categories are fixed or
  confirmed in bulk; rules the user wrote apply automatically.
- Ledger chat for questions about spending; useful answers can become
  dashboard widgets.
- Offline entry with drafts and resend while the app is open.

## Capabilities and Constraints

- UI copy is Korean; currency is Korean won, whole numbers only.
- Card text is read by TypeSafe Jev through the Speely server, never stored
  there, after `redactIdentifiers` on the client and again at the server. The
  design AI runs on the device (Qwen3-0.6B). The server runs no model.
- Every screen that sends text to Jev shows a disclosure, and Android
  auto-read uploads only under the consent version its disclosure was saved
  with. Optional consents can be refused without losing the core ledger.
- Observed facts, model estimates and user confirmations stay distinct.
  Duplicate, cancellation, refund and instalment handling is deterministic.
- First beta: selective transaction hiding only; no ads and no payments.
- Undecided (the user's): partial-cancellation and foreign-currency totals,
  the privacy policy text, the minimum device for the on-device design AI.

## Brand Commitments

- Name: Speely. Mark: the leaf (`app/design/brand/leaf.svg`, PR #127), in
  dark green (`#48543b`) and cream (`#f7f4ee`). The app splash is a dark green
  leaf on a cream field.
- The user's design rules (2026-12-05), binding on every design command:
  1. Visuals over sentences: the app over-explains with text, which is a UX
     anti-pattern; prefer visual cues (icons, state, layout, progressive
     disclosure) over explanatory paragraphs. Legal/privacy disclosures the
     code requires stay, but as short text with details behind a link or
     expander.
  2. Minimise scrolling: only the main dashboard (with its generated
     components) may scroll. The login page and the other plain pages fit one
     screen without scrolling on phone and desktop. The "숫자 너머 우리의
     일상을 기록하는 곳" frame leaves the login page; on wide (web/tablet
     landscape) screens the left half becomes a splash-like brand panel
     matching the app's splash (brand: the new leaf icon, dark green and
     cream, from PR #127 / app/design/brand/), the login form on the right; on
     phones the login is a single screen.

## Evidence on Hand

- Screens: `app/` (login `app/account/Auth.tsx`, dashboard and widgets under
  `app/ledger/` and `app/design/`, import under `app/import/`).
- Brand assets: `app/design/brand/` (the leaf mark), with the app icons and
  splashes generated from it (PR #127).
- Test data is synthetic only (`experiments/corpus/`). There are no
  testimonials, user counts, prices, press or real statements to show; never
  fabricate them.

## Product Principles

1. Privacy first: card text stays on the device except the redacted text Jev
   reads; ledger rows and amounts are never sent; disclosures stay truthful.
2. Exact money: whole won, sums by code, nothing invented.
3. Show, don't explain: state, icons and layout carry meaning; text is short
   and the details wait behind a tap.
4. One screen at a time: plain pages fit the viewport; the dashboard is the
   one place that scrolls.
5. Shared by default within the ledger, never beyond it.

## Accessibility & Inclusion

WCAG 2.x AA, checked by `tests/e2e/accessibility.spec.ts` (axe): 4.5:1 text
contrast, 44px targets and 16px fields on coarse pointers, no sideways scroll
at 320px wide. The plan's acceptance scenario adds large text, keyboard use,
narrow and foldable screens, and PC.
