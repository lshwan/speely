---
description: "Where content belongs: rules in .claude/rules say only what to do; decisions and footguns go to .trail/learnings via trail note; progress to docs/status; process explanations to docs/process; edit a rule only when the rule changes."
---

# Where rules, state and history live

`.claude/rules/*.md` and the agent files say only what to do. Current state,
pending work, measurements, "not yet migrated" lists and history go elsewhere,
so the rules stay short and stable.

| Kind of content                                              | Where it goes                                                   |
| ------------------------------------------------------------ | --------------------------------------------------------------- |
| A rule: what someone must or must not do                     | `.claude/rules/` (or `AGENTS.md` for roles and the review gate) |
| A decision, a ruled-out approach, a footgun found by digging | `.trail/learnings/`, saved with `trail note`                    |
| What was built and verified, step by step                    | `docs/status/implementation-progress.md`                        |
| How a process works and why                                  | `docs/process/`                                                 |
| Validation runs and their scope                              | `docs/validation/`                                              |
| The pstack workflow and how the repo binds it                | `.claude/skills/`; see `docs/process/pstack.md`                 |
| Product truth and the visual system design commands read     | `PRODUCT.md`, `DESIGN.md`; see `docs/process/impeccable.md`     |

Edit a rule file only when the rule itself changes. After a change lands, don't
rewrite the rules to describe the new state; save a learning instead. Before
editing a rule, check that the edit changes what someone must do, not just what
currently exists.
