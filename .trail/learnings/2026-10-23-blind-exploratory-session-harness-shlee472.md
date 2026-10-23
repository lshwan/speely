---
title: Blind exploratory session harness
author: Shlee472
date: 2026-10-23
branch: lshwan/blind-tester
cost: { minutes: 30, tokens: 419102 }
touches:
  - docs/process/exploratory-sessions.md
  - scripts/device/exploratory/adb-phone-driver.ts
  - scripts/device/exploratory/agent-launch.ts
  - scripts/device/exploratory/android-phone-setup.ts
  - scripts/device/exploratory/android-readings.ts
  - scripts/device/exploratory/blind-brief.ts
  - scripts/device/exploratory/blind-workspace.ts
  - scripts/device/exploratory/blindness.ts
  - scripts/device/exploratory/exploratory-session.ts
  - scripts/device/exploratory/ledger-invariants.ts
---

## Decided
- scripts/device/exploratory/ runs one blind session: admitPhone reuses the device suite's guards (physicalDeviceSerial, assertPhysicalHardware, assertInstalledAppTargets, assertCaptureIdle); server on 8797 (8791-8795 device/e2e, 8796 iOS) with the synthetic Jev preload; adb reverse tcp:4183 → 8797 and refuse any other mapping; teardown restores the previous mapping via redirectApi.
- The agent gets a fresh HOME and CLAUDE_CONFIG_DIR, so it needs CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY; `claude -p --restricted --tools Bash,Read,Write,Edit,Glob,Grep --permission-mode dontAsk --settings <harness file>`. The phone daemon starts locked and opens only after judgeBlindness passes on the stream-json init event.
- Typing into Speely uses Playwright page.keyboard.insertText (adb `input text` cannot carry Korean or emoji, and goes through the phone's shell).
- Airplane on also removes the adb reverse mapping: USB keeps the server reachable otherwise.

## Tried and ruled out
- `import { cptable } from 'xlsx/dist/cpexcel.full'` for EUC-KR: at runtime the ESM build exports the encoder as a separate `utils` export, which its .d.ts omits; cptable.utils is undefined.
- Map.groupBy: tsconfig lib is ES2023.

## Watch out
- Keep the workspace's `phone` script self-contained and chmod 0555: an agent able to rewrite it could run anything through the allowed `./phone` Bash rule.
- logcat: read events with `-e app\.speely\.diary` and the crash buffer with `--uid`, filtered on the phone, so other apps' lines never reach the host.
- Claude settings that fail validation are silently ignored under -p; keep the harness settings to permissions only.
