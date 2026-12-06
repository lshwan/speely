---
title: "The on-device design planner echoes the request as the diary title, and the output review refuses it"
author: Shlee472
date: 2026-12-06
branch: lshwan/design-review
cost: { minutes: 17, tokens: 180734 }
id: l-120d821e
scope: repo
status: active
src: agent
touches:
  - domain/design-plan.ts
  - tests/domain/design-generation.test.ts
  - tests/device/helpers/diary-screens.ts
  - server/diary/routes.ts
  - server/diary/service.ts
  - server/telemetry/log-records.ts
  - tests/server/request-telemetry.test.ts
  - domain/design-generation.ts
---

## Decided
- P16 on staging 938c8e1 failed because the review got one new text: the whole request. Measured from the load balancer's requestSize: review 721 bytes vs guard 613. The body difference is exactly what `texts: [<request>]` adds (107 bytes; the path adds 1). The setTitle echo is inferred, not seen.
- Real Jev with synthetic texts: the named title alone scores 0.82–0.86 (threshold 0.5). Title plus the whole request scores 0.15. Texts that repeat request fragments ("복숭아 테마", "손글씨 글꼴") score about 0.5, a coin flip.
- Fix: a setTitle value that is a verbatim span of the request around a title the request names ("제목을 X로 해 줘") is replaced with X. The rule is conservative on purpose. When unsure it keeps the planner's value, and the review decides as before.
- `design.reviewed` now carries outcome (no_new_text/allowed/refused) and textCount, refusals included. A refused review is readable from logs without byte arithmetic.

## Tried and ruled out
- A blacklist of Korean connectives (고/며/서) for clause-spanning captures. It kept missing forms (면서, 채로, 되, a second topic) and rejected real words (가을). Replaced by: any word in the capture ending in a particle or connective rejects it. A false reject falls back to the old behaviour.
- Taking the named title whenever the model's title merely contains it. That cut creative titles down to a descriptor ("봄 느낌 가득한 소비 일기" → "봄 느낌").

## Watch out
- An agent may not run the 0.6B model. The fix is checked against a scripted planner. The next real check is the staging phone step or `SPEELY_DEVICE_MODEL=1` device spec.
- To size what a phone sent without logging it, compare LB requestSize between two requests in the same session. Headers cancel out.

In the code: domain/design-plan.ts (withNamedTitle), domain/design-generation.ts, server/diary/routes.ts, server/telemetry/log-records.ts, tests/device/helpers/diary-screens.ts.
