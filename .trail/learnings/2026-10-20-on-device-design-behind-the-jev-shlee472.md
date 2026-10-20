---
title: On-device design behind the Jev guard
author: Shlee472
date: 2026-10-20
branch: lshwan/local-llm-design-only
cost: { minutes: 42, tokens: 531498 }
touches:
  - tests/e2e/design-guard.spec.ts
  - ".github/workflows/check.yml"
  - Dockerfile
  - app/App.tsx
  - app/design/useDesignGenerator.ts
  - app/model/DeviceModelSetup.tsx
  - app/model/design-client.ts
  - app/model/local-model.ts
  - app/model/native-model.ts
  - domain/design-generation.ts
---

## Decided
- Diary design runs only on the device engine (web wllama, Android NativeInference, iOS capacitor-llama) with the downloaded model; the server runs no LLM.
- Design grammar is hand-built GBNF (domain/json-grammar.ts, domain/design-plan.ts) per household (person/group-category aliases, document widget indexes), because node-llama-cpp cannot run on the device.
- Jev guard is two group routes: /design/guard (request, two nouls in one call) and /design/review (new title/memo text; skipped without Jev when there is none). Shared JevClient Seoul-day quota; fixed Korean messages; fail closed.
- The guard is client-enforced; a modified app can skip it, but saved output is still bounded by the zod dashboard contract.
- ai_usage is left in place (no migration); the legacy Android capture modelOutput branch is kept.

## Tried and ruled out
- Calling the design-client app module from App.tsx: violates component→hook→module; go through app/design/useDesignGenerator.ts.
- A production seam for e2e model stubbing: unnecessary, tests route the Vite-served wllama module (tests/e2e/helpers/design-model.ts).

## Watch out
- Android caps maxTokens at 1400; design plan max tokens must stay at or below it.
- Progress callbacks can trigger logout; native-model rechecks the active session after every onProgress.
- When the document was not edited during generation, the design is applied directly (no review region); the review region appears only after a concurrent manual edit.
- e2e API runs with an empty TYPESAFE_API_KEY, so the real guard route answers 503 — that is the Jev-down path.
