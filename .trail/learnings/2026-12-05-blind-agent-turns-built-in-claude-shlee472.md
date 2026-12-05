---
title: "Blind agent turns built-in Claude plugins off through the harness settings, by exact id"
author: Shlee472
date: 2026-12-05
branch: lshwan/blind-plugins
cost: { minutes: 7, tokens: 160285 }
id: l-8a7e6b2a
scope: repo
status: active
src: agent
touches:
  - docs/process/exploratory-sessions.md
  - scripts/device/exploratory/agent-launch.ts
  - scripts/device/exploratory/exploratory-session.ts
  - scripts/device/exploratory/session-targets.ts
  - tests/tooling/exploratory-harness.test.ts
  - tests/tooling/exploratory-staging.test.ts
---

## Decided
- The claude CLI (2.1.337) loads built-in plugins even from a fresh HOME: cc-plugin-agents-md (reads instruction files, so it breaks blindness), -privacy, -plugin-authoring, -verbs, and -telemetry unless CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC is set. The blind session's harness settings disable each with `enabledPlugins: { "<name>@builtin": false }`; this amends the earlier "keep harness settings to permissions only" note. The blindness check stays strict: a new built-in plugin a later CLI adds refuses the session until its id joins the list.
- Session reports never carry key values: summary.json records the local target's Jev key only as present/absent.

## Tried and ruled out
- `--safe-mode` and `--restricted`: both leave built-in plugins loaded. `--bare` forbids OAuth (the agent's login is a CLAUDE_CODE_OAUTH_TOKEN).
- `"*@builtin": false`: ignored; only exact ids work.

## Watch out
- Probe a CLI upgrade with a fresh HOME and the harness's plan; the init event's `plugins` must be []. In the code: builtInPlugins in scripts/device/exploratory/agent-launch.ts, summarizeTarget in session-targets.ts.
