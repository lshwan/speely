---
title: "Typed won amounts are read strictly and the field's own commas behave like they are not there"
author: Shlee472
date: 2026-12-07
branch: lshwan/design-u3
cost: { minutes: 16, tokens: 121086 }
id: l-95e4e082
scope: repo
status: active
replaces: l-ff1b7a5a
src: agent
touches:
  - domain/won-input.ts
  - tests/domain/won-input.test.ts
  - app/import/ManualEntryForm.tsx
  - tests/e2e/import-entry-layout.spec.ts
  - app/import/useManualEntry.ts
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - DESIGN.md
  - app/styles/import.css
  - tests/acceptance/helpers/card-text-import.ts
  - tests/acceptance/scenarios/ledger.ts
---

## Decided
- A typed amount is never rescaled or guessed. Commas are accepted only between whole three-digit groups; a fraction only as .0 or .00 after a well-formed integer. '5.000', '4 500,00', '12,34', '1e3', signs and real fractions are refused with a Korean message, not converted.
- The grouping commas the field adds are its own: a single typed digit or deletion inside a grouped amount regroups it. Backspace/Delete that removes only one of those commas removes the digit on the far side, so the caret never jumps to the end.
- Any other deleted character ('.', '-', '원') is taken literally, never as a lost digit.

## Tried and ruled out
- Stripping every comma and dot before parsing: silently turned '5.000' into 5 and '4 500,00' into 450000.
- Restoring the caret only when the regrouped text changed: deleting a comma left the text identical and threw the caret to the end.

## Watch out
- Caret is restored by digit count, so full-width digits must be counted after NFKC.
- Some Android keyboards send insertCompositionText; it currently maps to a strict 'replace' read, unconfirmed on a real phone.

In the code: domain/won-input.ts (readTypedWon, editTypedWon), app/import/ManualEntryForm.tsx (AmountField, editKind), tests/domain/won-input.test.ts, tests/e2e/import-entry-layout.spec.ts.
