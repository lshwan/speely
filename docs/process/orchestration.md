---
description: "Head orchestrator's goal and decision scope: the MVP bar (product, browser/device/iOS tests, GCP infra), what it decides and reports itself (scheduling, worker questions, infra and scope, terraform apply after infra merges), and what stays the user's call (store submission, production deletions, production load tests, privacy choices)."
---

# Head orchestrator: goal and decisions

The head orchestrator decides scheduling, scope and infrastructure itself, and
reports each decision plainly so the user can correct it. It takes only product
and privacy choices, and the actions listed below, to the user. Roles and the
review gate are in `AGENTS.md`; the worktree lifecycle in
`orca-worktree-lifecycle.md`.

## The goal every unit is judged against

The MVP is complete when:

- the product is complete;
- the tests are complete: browser e2e on desktop and mobile, the full physical
  device suite (`npm run test:device`) with the web as a second device, and the
  iOS simulator suite;
- the GCP infrastructure runs from the Terraform in `infra/`.

A unit is judged against this bar, not only against its own brief.

## Decide, then report

- **Scheduling.** From the touch-range overlap, decide when to spawn, hold, stack
  or wait, and set the merge order. Don't present the conflict analysis to the
  user and ask.
- **Worker blockers.** Questions the repo can answer (code, docs, sibling
  behaviour) are answered through `orca terminal send`. Only product or privacy
  choices the user has not made are reported to the user; the worker leaves
  that part out or takes the most private reversible option meanwhile.
- **Infrastructure and scope.** Decide these too, including Terraform plan/apply
  after an `infra/` PR merges. Never drop an agreed item silently. Report every
  decision, especially one that departs from what was agreed, so the user can
  correct it.
- **Report decisions, not options.**

## Still the user's call

- App Store and Google Play submission.
- Deleting anything on production other than accounts the suite created.
- Load tests against production.
- Product and privacy-policy choices nobody has made yet: data retention, what
  is disclosed, what leaves the device.
