---
title: Jev capabilities for replacing the local GGUF jobs (Oct 2026)
author: Shlee472
date: 2026-10-20
branch: lshwan/jev-everything
cost: { minutes: 4, tokens: 111921 }
---

## Decided
- Latest Jev is `jev-1.14.0` (alias `jev-preview`, released 2026-10-14); `jev-latest` still points at 1.13.0. Pin the versioned id.
- Jev primitives are choice / score / noul / box only. It never generates text, numbers or spans. Field extraction follows TypeSafe's "pre-parsed value extraction" cookbook: deterministic code proposes candidates (regex amounts/dates, token spans for merchants), Jev picks one, code copies it verbatim.
- Synthetic probe 2026-10-20 (jev-1.14.0): Korean card SMS with token candidates picked merchant "가나다커피 역삼점" (0.99) and 6,800원 over the 누적 total (1.0); purchase noul 0.96; 497 input tokens.
- Images: header `TypeSafe-Danger-Zone-Images: true`, asset `{type:'image',format:'png',data_base64}`. A 720x260 PNG was refused ("Invalid image dimensions."); 512/768/1024 square PNGs worked. With supplied candidates, 1.14 read Korean text in a synthetic screenshot correctly (merchant, amount, row count, all 1.0).

## Tried and ruled out
- Screenshot import through Jev alone: it can only choose among candidates it is given, and the app has no OCR (and no screenshot import today), so merchant text has no candidate source.
- Server design (diary) via Jev: needs free-text note titles/contents, arbitrary #RRGGBB colours and multi-action plans; only reachable by a lossy choice decomposition, a product change.

## Watch out
- docs.typesafe.ai/models says "text only" while /images says 1.13 and 1.14 accept images; the API accepted images on 1.14.
- Image dimension rules are undocumented; non-square images failed.
