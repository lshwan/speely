---
title: Jev key is TYPESAFE_API_KEY; prompt context router via Jev
author: Shlee472
date: 2026-10-19
branch: main
cost: { minutes: 16, tokens: 102490 }
touches:
  - README.md
  - docs/features/android-capture-ownership.md
  - docs/features/android-capture-retries.md
  - docs/features/android-notification-access.md
  - docs/features/android-permissions.md
  - docs/features/backup-recovery.md
  - docs/features/community-patterns.md
  - docs/features/design-drafts.md
  - docs/features/device-erasure.md
  - docs/features/group-categories.md
---

## Decided
- The server's Jev credential is TYPESAFE_API_KEY (was JEV_KEY). Dated docs in docs/status and docs/research still say JEV_KEY as history; start the API (including the port-4183 local beta) with TYPESAFE_API_KEY or category suggestions return 503.
- .claude/hooks/context-router.py runs on UserPromptSubmit: it asks Jev (TYPESAFE_API_KEY, 3 s timeout, fails open) which subagent owns the prompt and which rules, skills and docs/**/*.md apply, ranking by each file's `description` frontmatter. Every doc in docs/ carries a description; add one to new docs.
- Oct 2026 check: expected doc ranked first for 20/20 sample prompts, 19/20 above the 0.5 gate; unrelated prompts surfaced nothing.

## Watch out
- The hook sends each prompt plus up to 1500 chars of the previous assistant reply to api.typesafe.ai; do not paste real card SMS or statement text into prompts.
- Hooks read the Claude Code process environment; restart Claude Code after setting TYPESAFE_API_KEY in the shell profile.
- Rules files have no description frontmatter, so they score just under the gate for coding prompts.
