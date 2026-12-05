---
title: "Blind agent turns every built-in Claude plugin off through the harness settings, by exact id"
author: Shlee472
date: 2026-12-05
branch: lshwan/blind-plugins
cost: { minutes: 6, tokens: 16819 }
id: l-181d0554
scope: repo
status: active
replaces: l-8a7e6b2a
src: agent
touches:
  - scripts/device/exploratory/agent-launch.ts
---

## Decided
- The claude CLI (2.1.337) loads built-in plugins even from a fresh HOME: cc-plugin-agents-md (reads instruction files, so it breaks blindness), -privacy, -plugin-authoring, -verbs, and -telemetry unless CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC is set. The binary carries 20 cc-plugin-* ids; the blind session's harness settings disable all of them with `enabledPlugins: { "<name>@builtin": false }`. This amends the earlier "keep harness settings to permissions only" note. The blindness check stays strict: a built-in a later CLI adds loads, refuses the session, and needs its id added.
- Session reports never carry key values: summary.json records the local target's Jev key only as present/absent.

## Tried and ruled out
- `--safe-mode` and `--restricted`: both leave built-in plugins loaded. `--bare` forbids OAuth (the agent's login is a CLAUDE_CODE_OAUTH_TOKEN).
- `"*@builtin": false`: ignored; only exact ids work.

## Watch out
- Ids the CLI does not know are accepted under -p (probed: plugins stayed off), so listing extra ids does not void the settings file.
- On a CLI upgrade, list the binary's ids (`strings` on the claude binary, grep cc-plugin-) and probe with a fresh HOME and the harness's plan; the init event's `plugins` must be []. In the code: builtInPlugins in scripts/device/exploratory/agent-launch.ts, summarizeTarget in session-targets.ts.
