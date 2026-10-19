---
title: Repo orientation and where project status lives
author: Shlee472
date: 2026-10-19
branch: main
cost: { minutes: 1, tokens: 44725 }
touches:
  - docs/beta-current-status.md
  - docs/beta-readiness.md
  - docs/implementation-progress.md
---

## Decided
- Authoritative status docs: docs/beta-current-status.md (latest checkpoints, newest first), docs/beta-readiness.md (gate table), docs/implementation-progress.md (full log, append at end). MVP is NOT complete; docs must never claim it is.
- User priorities: iPhone validation is deprioritized; user is preparing real SMS samples; two privacy/retention choices are unanswered — do not implement a retention policy without them.

## Tried and ruled out
- Direct whole-row statement extraction with the on-device 0.6B model (and 1.7B/LFM candidates) failed; current path is model-assisted column mapping + explicit confirmation.

## Watch out
- Do not write to the user's S24 install, the port-4183 local beta ledger, or its 60 preview drafts; prior sessions preserved them and verified fingerprints.
- Full regression = `npm run check && npm run test:e2e` (~31 min); the 22 skips (20 real-model, 2 scanner) are not counted as passes.
- Keep card samples, .data/, .models/, .cache/ out of Git; no push/deploy/store submission without user authorization.
