---
title: On-device design and model download on the S24
author: Shlee472
date: 2026-10-22
branch: lshwan/device-llm
cost: { minutes: 10, tokens: 192144 }
touches:
  - playwright.device.config.ts
  - server/index.ts
  - server/model/model-downloads.ts
  - tests/device/helpers/device-settings.ts
  - tests/device/helpers/test-ledger.ts
  - tests/e2e/helpers/e2e-servers.ts
  - tests/device/helpers/app-memory.ts
  - tests/device/helpers/device-model.ts
  - tests/device/helpers/recording-proxy.ts
  - tests/device/on-device-design.spec.ts
---

## Decided
- tests/device/on-device-design.spec.ts is opt-in: SPEELY_DEVICE_MODEL=1 (playwright.device.config.ts testIgnore otherwise). When set, config refuses to start without the 639,446,688-byte GGUF at server modelDirectory/modelFileName (exported from server/model/model-downloads.ts) or TYPESAFE_API_KEY.
- Phone API calls are native, so the spec sees guard/review/model-download calls through a recording HTTP proxy (tests/device/helpers/recording-proxy.ts) on port 8795 (modelProxyPort, in deviceSuitePorts and the e2e reserved range). The proxy also cuts the next model response once to simulate an interruption.
- Peak memory is sampled from `dumpsys meminfo app.speely.diary` (TOTAL PSS/RSS) during the retry; latency comes from proxy timings. Both are attached as evidence, not thresholds.
- The spec removes the installed model with `run-as` before starting, so the S24 beta APK must be debuggable.

## Tried and ruled out
- Asserting byte-range resume: Android NativeModelFilesPlugin has none. On failure it deletes the .part file, and a retry downloads the full file again (the server reserves the full size each time). The spec asserts that the retry completes and records isRangeRequest/reservedModelBytes.

## Watch out
- Asserting an exact theme from the 0.6B model would make the test depend on model quality. The spec asserts a schema-valid design that differs from the baseline and survives a restart.
- Capacitor may log the rejected native install to the console; the spec ignores only page errors that carry the download-failure text.
