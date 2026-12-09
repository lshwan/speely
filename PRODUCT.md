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
- The privacy policy, not the screens, explains what is sent to Jev and
  how (user decision 2026-12-07); screens keep only the drafts line and the
  consents. Android auto-read uploads only under the consent version its
  disclosure was saved with. Optional consents can be refused without losing the core ledger.
- Observed facts, model estimates and user confirmations stay distinct.
  Duplicate, cancellation, refund and instalment handling is deterministic.
- Instalments in statistics (user decision 2026-12-04; rule in
  `domain/ledger.ts` `ledgerShares`, split in `domain/installments.ts`). The
  ledger keeps one row per purchase as recorded; only statistics spread
  (dashboard widgets, period totals, the chat total and the query summary).
  - A purchase of N months (N ≥ 2) counts in N consecutive months, the first
    being the purchase's own Seoul month. Each month's part falls on the
    purchase's day of month, or that month's last day when it is shorter
    (1/31 → 2/28).
  - The amount splits into equal whole-won parts; the won that do not divide
    evenly go to the first month, as Korean card issuers bill them, so the
    later months stay equal. The parts always sum to the amount exactly.
  - A refund linked to an instalment purchase counts through that purchase:
    the purchase minus all its linked refunds is split by the same rule over
    the same months. A full cancellation leaves every month at 0원; a partial
    one never turns a month negative, and earlier months change when it is
    recorded. Filters (category, people, merchant) follow the purchase.
  - An unlinked refund that carries its own instalment count (N ≥ 2, as a
    card's cancellation of an instalment purchase does) is split by the same
    rule from its own date, as a negative. Cancelled in the purchase's month,
    it nets every month to 0원; cancelled in a later month, its months shift by
    that much, so a link (원 결제 연결) is what makes it exact.
  - A refund with no instalment count of its own (1 month) counts in full on
    its own day, as before; so do a one-month purchase and a refund linked to
    a one-month purchase. Left unlinked against an N-month purchase, it would
    show a negative month followed by the purchase's remaining parts as
    spending that no longer exists.
  - So a cancellation typed by hand (직접 기록, 취소·환불) is linked for the
    person: when exactly one of their own purchases has the same merchant, is
    dated on or before the refund and has enough left, and that purchase is
    an instalment one, 원 결제 연결 starts on it, and the months come out as
    the linked rule above. Choosing 연결하지 않음 or another purchase keeps
    that choice; no match, more than one (one-month purchases included), or
    a one-month match leaves the link to the person.
  - Rows a view leaves out (hidden rows, when they exist) are removed before
    spreading, so a hidden refund stops lowering its purchase.
  - Only won are stored, so foreign-currency instalments are out of scope.
- First beta: selective transaction hiding only; no ads and no payments.
  Rules (2026-12-06, `docs/features/transaction-hiding.md`): only the
  recorder hides or shows a row, including one naming another member as card
  holder or spender. To every other member it does not exist: not in the
  list, search, widgets, totals, instalment months or chat, and refused like
  a missing row on write. The recorder still sees it, marked, and counts it.
  A refund linked to a hidden purchase is hidden with it. Hiding is not an
  edit: the revision stays.
- Undecided (the user's): foreign-currency totals,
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
