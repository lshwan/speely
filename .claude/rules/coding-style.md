# Coding style

Applies to any code you write or edit in this repo. Most of it is TypeScript
(`app/` React 19, `server/` Fastify + SQLite, `domain/`, `scripts/`, `tests/`);
the native shells are Java (`android/`) and Swift (`ios/`).

## Naming

Names carry the description, so the comment doesn't have to. Spell them out.

- **Case conventions**: `camelCase` for variables, functions, methods and object
  keys, and for module-level constants too — the repo's established convention
  (`extractionMaxTokens`, `workbookByteLimit`, `mailDailyLimit`), so do not
  introduce `UPPER_SNAKE_CASE` in TypeScript; `PascalCase` for types,
  interfaces, classes and React components (and the `.tsx` file that holds a component —
  `ImportDialog.tsx`); kebab-case for non-component module files
  (`table-mapping.ts`). Zod schemas end in `Schema` and their inferred type drops
  it (`transactionInputSchema` → `TransactionInput`).
- **No abbreviations, no single letters.** Write `transaction`, not `t` or `tx`;
  `response`, not `res`; `request`, not `req`; `error`, not `e` or `err`;
  `element`, not `el`; `index`, not `idx`; `previous`, not `prev`; `message`, not
  `msg`; `button`, not `btn`. A short scope is not a licence —
  `rows.map(row => …)`, never `rows.map(r => …)`.
- **The exceptions, and only these**: loop counters `i`/`j` over plain integer
  ranges; `x`/`y` for literal coordinates; the domain's own established words —
  `id`, `url`, `api`, `json`, `csv`, `tsv`, `xlsx`, `sms`, `db`, `sql`, `csrf`,
  `ui`, `gguf`, `jni`, `wasm`, and project names like `Jev`. Treat these as words
  in camelCase (`groupId`, `parseCsv`, `jevCategory`).
- **Match the surrounding code's names.** Much of this codebase uses short names
  (`t`, `a`/`b`, `fn`). Lines you touch keep the file's existing names; do not
  rename as a drive-by. New functions and new variables are spelled out. If both
  readings are open, spell it out.
- **Say what it is, not what type it is.** `pendingImports` beats `importArray`;
  `selectedGroupId` beats `groupIdString`. Put the unit in the name when a wrong
  unit would be silently wrong: `timeoutMs`, `retryAfterSeconds`, `sizeBytes`,
  `amountWon`.
- **Functions are verb phrases** (`parseExtraction`, `redactIdentifiers`),
  **predicates read as questions** (`isArchived`, `hasConsent`, `canEdit`),
  **classes and types are nouns**. React hooks start with `use`; callback props
  start with `on` (`onConfirm`) and the component's own handlers with `handle`.
  Avoid `data`, `info`, `result`, `temp`, `obj`, `value`, `item`, `doThing` as
  final names.

## Types

- `strict` is on; keep it meaningful. No `any` — use `unknown` and narrow it.
  Untrusted input (request bodies, stored JSON, native-bridge payloads, model
  output) is parsed with a zod schema at the boundary, as the existing code does,
  then typed from there.
- No non-null `!` and no `as` casts to silence the checker. A cast is acceptable
  only right after a check the compiler cannot follow, and gets a one-line reason.
- Model alternatives as discriminated unions (`{type:'existing'} | {type:'incoming'}`)
  and handle them with an exhaustive `switch` ending in a `never` check — not a
  boolean pair or optional fields that are only valid together.
- Explicit return types on exported functions and `Store` methods whose return
  shape is not obvious from one line. `import type` for type-only imports.
- Shared contracts between client and server live in `domain/` (zod schema +
  inferred type) — one definition, never a hand-copied interface on each side.

## Structure

Keep every function and module as short as readability allows — readability wins
when the two conflict. Applies to new code and code you are substantively
rewriting; an existing long function or component you touch for one fix is not
refactored as a drive-by — name it as a refactor candidate instead.

- **One function, one job, one level of abstraction.** A block that needs a header
  comment is a function whose name is that comment. A React component that has
  grown several independent concerns gets child components or a custom hook,
  named for the concern. Never split into call chains a reader must hop through
  to follow one computation — a linear pipeline that reads top to bottom can
  stay whole.
- **Flat control flow.** Guard clauses and early returns over nested `if`s. A long
  `if/else` on a mode string wants a discriminated union + `switch`, or a
  `Record<Mode, Handler>` lookup. No nested ternaries.
- **Small, honest signatures.** Past three or so parameters, take a single typed
  options object. No boolean flags that switch behavior (`load(id, true)`) — two
  functions, or a named option with a union type. One return shape: several
  values go in a named object type, never a positional tuple, and never
  `undefined` on one path and an object on another unless the type says
  `T | undefined` and callers must handle it.
- **Pure core, side effects at the edges.** Parsing, validation, ledger math,
  duplicate detection and table mapping stay pure (mostly `domain/`), runnable on
  synthetic input with no database, network, model, DOM or native bridge. I/O
  lives in `Store`, Fastify routes, `app/api.ts`, the native plugins and workers.
- **Money is integer won.** Never floating-point arithmetic on amounts; never
  silently round. Sums stay exact.
- **No surprise mutation.** Do not mutate arguments, props or React state. Return
  new arrays/objects; use `readonly` / `ReadonlyArray` on parameters that must not
  change.
- **No global mutable state.** Module scope holds imports, constants, types and
  definitions. Constants are `const`, never reassigned, and immutable (`as const`,
  `ReadonlySet`, `Object.freeze`), never a module-level array or map that code
  pushes into. No module-level `let`, caches or counters — put state in an
  explicit object (a class instance, a closure created by a factory, React state
  or context). Existing module-level state is not refactored as a drive-by.
- **Async discipline.** No floating promises: `await` them, return them, or
  `void` them with a reason. Cancellation threads an `AbortSignal` through; use
  `app/abort-scope.ts` to combine signals — `AbortSignal.any` does not exist on
  older Android WebViews. Clear timers and listeners in `finally` or the effect
  cleanup.
- **React.** Function components and hooks only. Effects are for synchronising
  with outside systems, not for deriving state — compute derived values during
  render. Every effect that subscribes, fetches or starts a timer returns a
  cleanup, and ignores late responses after unmount or a newer request.
- **A script file is an entry point or a library, never both.** Entry points
  under `scripts/` and `experiments/` are ESM run with `tsx` and may use
  top-level `await`; nothing imports them. A module other files import
  (`web-build-evidence.ts`, `physical-device.ts`, the fault proxies, the
  grammar helpers) only exports — no top-level work, no model loading, file
  reads, database opens or server starts at import time. Parse
  `process.argv` / environment in the entry point and pass values down.
- **One source of truth per setting.** A default path, port, limit or model file
  is defined once and read from there. Output paths encode every parameter that
  distinguishes two runs, so they cannot overwrite each other.
- **Cohesive modules, one-way dependencies.** Name a module by what it holds
  (`retry-after.ts`, `csv-framing.ts`) — no `utils.ts` / `helpers.ts` /
  `common.ts`. `domain/` imports neither `app/` nor `server/`; `app/` and
  `server/` never import each other; nothing in `app/`, `server/` or `domain/`
  imports `scripts/`, `experiments/` or `tests/`; only `scripts/`,
  `experiments/` and `tests/` may reach into the app layers. `domain/` imports
  no `db/` either, and `db/` imports no other layer (not even `domain/`).
  `npm run check:architecture` (`scripts/review/architecture-rules.ts`)
  enforces these directions and the roles below; change the rule there and here
  together. It does not check template-literal
  `import()` paths, so don't use them across layers. No circular imports, and
  no dynamic `import()` to hide one (dynamic import for code splitting or
  optional native modules is fine).
- **One home per kind of file.** App code: `app/` (shell at the root: `App.tsx`,
  `main.tsx`, `api.ts`; features in `account/`, `offline/`, `import/`,
  `design/`, `ledger/`, `model/`, `native/`), `server/` (`app`, `index`,
  `store`, `static-web` at the root; `auth/`, `account/`, `groups/`, `ledger/`, `diary/`, `mail/`,
  `backup/`, `extraction/`, `model/`, `telemetry/`),
  `domain/` (ledger contracts at the root; `extraction/`). A new module goes in
  the feature folder it serves. Database schema: `db/` (`migrations.ts` holds
  the numbered migrations, `migrate.ts` the runner `Store` calls on open).
  Product tooling: `scripts/build/` (assets, web-build evidence, native
  patching/packaging), `scripts/operations/` (local beta, backup),
  `scripts/regression/` (browser/server regression runners),
  `scripts/review/` (lint and architecture checks with their baselines),
  `scripts/device/{android,ios}/` (emulator, simulator and phone harnesses; fault
  proxies at `scripts/device/`). Model research: `experiments/` (`server-model/` holds the Jev
  evals), with the synthetic corpus in `experiments/corpus/` — unit tests and
  evals both read it from there. Scanners: `security/`. Tests: `tests/` by
  the layer under test — `client/`, `server/`, `domain/`, `db/`, `tooling/` — and
  Playwright in `tests/e2e/` (helpers and global setup alongside); specs that drive
  the installed app on a physical phone in `tests/device/`
  (`playwright.device.config.ts`). Local outputs stay in
  ignored `.cache/` and `reports/`; `.data/` is for real ledgers only.
- **App files have one role each, told by their name.** A component
  (`PascalCase.tsx`) renders and holds UI state; it imports components, hooks,
  `domain/` and `react`/`lucide-react` only. A hook (`useName.ts`) connects
  components to the outside world: it calls app modules and must not import a
  component, and it exports only hooks (and types) — a constant, helper or
  context it holds stays private to the file or moves to an app module named
  for what it holds. An app module (`kebab-case.ts`: `api.ts`, `offline/`, model
  clients, native adapters) does the I/O and never imports a component or hook.
  Native platform SDKs (`@capacitor/*`, `@cantoo/*`, `@wllama/*`) load only in
  app modules. Type-only imports are exempt from all of these.
- **Server features are three kinds of file**, in `server/<feature>/`.
  `routes.ts` is the HTTP adapter: parse with zod, call the service, shape the
  response and cookies — no SQL, no business rules. `service.ts` holds the use
  cases: authorization (session, ownership, membership, revision), transaction
  boundaries (`Store.atomic`), and calls into `domain/` and repositories.
  Repository modules are SQL only: typed rows in and out, no decisions.
  `createApp` holds only platform setup. Never query a table another feature's
  repository owns — import its function. Code that predates this shape moves
  into it when its feature next changes.
- **Restraint before abstraction.** Wait for the third copy before abstracting —
  two similar blocks are often coincidence. Prefer functions to classes; a class
  with no state, or only a constructor plus one method, is a function. No base
  class with a single subclass.
- **No magic values, no dead code.** Meaningful literals become named constants,
  unit in the name (`workbookByteLimit`, `emailVerificationLifetimeMs`). No commented-out code,
  unused parameters, exports nobody imports, or unreachable branches — delete
  them.

## Prohibited patterns

Security and performance hazards, checked on every PR in CI by `npm run lint`
and `npm run check:architecture` (`scripts/review/`):

- SQL that is not a literal in its `prepare`/`exec` call (interpolated,
  concatenated or passed in a variable): bind values with `?`.
- HTML from strings: `dangerouslySetInnerHTML`, `innerHTML`/`outerHTML`
  assignment, `insertAdjacentHTML`, `document.write`; and `eval`/`new Function`.
- `fetch` outside `app/api.ts`, which carries the CSRF token and error handling.
- `localStorage`/`sessionStorage` outside the named storage modules (the list in
  `architecture-rules.ts`); never with ledger data.
- `console.*` in `server/` (it logs through `server/telemetry/`), and
  `console.log`/`info`/`debug` in `app/`, `domain/`; card text must never
  reach a log.
- Calling a logger method (`request.log.info(…)`, `logger.error(…)`) in
  `server/` outside `server/telemetry/server-logger.ts`: use `logEvent`,
  `logRequest`, `logRefusal` or `logError`.
- `Math.random` for anything (use `crypto`), `RegExp` built from data, and
  `postMessage` to `'*'`.
- Synchronous (`…Sync`) calls in `server/` outside start-up
  (`server/index.ts`); array indexes as React keys.
- `eslint-disable` / `oxlint-disable` comments and `@ts-ignore` /
  `@ts-expect-error` / `@ts-nocheck`: fix the finding instead.

## User-facing text

UI copy and user-visible error messages are Korean, matching the existing screens.
Identifiers, logs and code comments are English. Never log or persist raw card
text, statement rows or other personal data beyond what the feature stores by
design. The rules in force: raw text is stored only on the device (encrypted
drafts and capture queue). To be read it leaves the device only for Jev, through
the Speely server and never stored there (one exception, below): card text for extraction, table
column headers (no rows) for column suggestion, merchant names for categories,
the user's question for ledger chat. Ledger rows, amounts and household names
the user did not type are never sent. Everything sent to Jev goes through
`redactIdentifiers` first, on the client and again at the server. The privacy
policy page (`server/policy-pages/privacy.html`) states, per feature, what is
sent, the redaction, the Speely server and Jev, and that nothing is stored
there but the categorization log; the screens that send show no Jev or
mechanism notice. The one exception is the Android auto-read consent text,
consented under `AUTO_READ_DISCLOSURE`: it stays word for word, and changing
it needs the user's go and a new consent version. What stays on screen is
listed in `design.md`. Ledger history is never sent as examples.
Transaction-save payloads are strict zod schemas with no raw text, and source
identity travels only as a SHA-256 `sourceKey`; error responses carry fixed
messages and zod field paths, never upstream bodies (the duplicate-review 409
returns the caller's own candidate rows by design); native code logs no input.
Android auto-read uploads only under the consent version the current
disclosure was saved with (`AUTO_READ_DISCLOSURE`).

Server logs and spans are operational telemetry, and they follow one rule:
- **What may be logged**: ids, counts, sizes, durations, statuses and fixed
  enums — opaque account, ledger, transaction ids; route templates and paths
  whose parameters are ids; method, status, latency, byte sizes, media type,
  HTTP version; app kind/version, user-agent family, first language tag;
  whether a session cookie or CSRF header was present (never the value);
  rate-limit counts; outcomes, reason classes, error class and code, zod issue
  paths and codes, `ApiError` status and its fixed text; provider request and
  message ids, model id, token counts; process health; trace and span ids.
  Checkpoint names, and the frames (repo-relative file, line, function) of an
  error's stack — never the error's message.
- **Log levels**, each with one job; every level obeys this whole rule — the
  never-list and the categorization exception included:
  - `error` — a request or job failed in a way the code did not handle as an
    outcome (`server.error`, 5xx); someone must look.
  - `warn` — something went wrong on our side but was handled: a retry, a
    fallback, an upstream that failed or timed out, a limit reached. A
    client's invalid or unauthorised request is an `info` refusal.
  - `info` — normal operation and the checkpoints of the logic
    (`device-cloud-logs.md`): every request and job with its outcome, every
    state change, where a flow decides and why (outcome and reason class),
    each external call and its result, each step of a multi-step job.
  - `debug` — development only: the detail too fine or too frequent for
    production — timings of sub-steps (each named statement, `Store.atomic`,
    each phase of a Jev call, backup or model download), the shape after each
    stage (row and draft counts, sizes, candidates compared), internal
    mechanics (each retry attempt and its backoff, cache hits, outbox and queue
    state), the zod issues past the capped list `info` keeps, how settings resolved at start-up,
    and outbound call metadata (provider status, header names, timings). Debug
    adds volume and granularity, never data.
  Pick the level by what happened, not by how loud it should be.
- **Through which module**: only `server/telemetry/`. Every record is a zod
  schema in `log-records.ts`; a new field or event is added there, with a test.
  The logger's hook replaces anything else with `log.rejected`, drops child
  bindings and redacts identifiers in stacks; only `logError` reduces a stack
  to its frames, so any record that carries a stack goes through it. The span
  exporter strips attributes not in
  `SpanFields`. The request hook puts the operation (method, route, path or
  job) and trace context into the async context, so services never take a
  logging parameter.
- **What never may**: request or response bodies, card or statement text,
  merchant names, amounts, household or person names, emails, passwords,
  cookies, CSRF tokens, Authorization headers, reset/verify/invite tokens,
  query strings, IP addresses (the load balancer's logs hold those), Jev
  prompts or answers, zod input values, SQL parameters, free-form messages
  built from input. Production logs at `info` (so `info`, `warn` and `error`)
  and never at `debug`: debug is for development only — device runs and their
  temporary servers log at `debug`; unit tests and other local runs are silent
  unless `SPEELY_LOG_LEVEL` asks.
- **The one exception — the anonymous categorization log**: merchant names for
  categories (as sent to Jev, after `redactIdentifiers`) are kept with Jev's
  suggestion and the user's final category, in the `jev-categorization` stream
  only (`server/telemetry/categorization-log.ts`, its own bucket and retention,
  agreed to through `categoryAgreement`). Its entries carry no account, ledger,
  member, trace or span id, address, client or version, and no time finer than
  the Seoul day; a client-minted batch id that exists nowhere else links
  suggestion and outcome, and a request without one (an older client that never
  asked for the agreement) is not recorded. Merchant strings that may name a
  private person (`isPersonIdentifying`) are dropped and only counted. The
  request logs keep no sizes or token counts for categorization calls, since
  those re-derive from merchant lengths and would re-link an entry. Extraction text, column
  headers, chat questions and design requests never enter it, and the request
  logs never carry its merchant names.

## Comments

Minimal by default — prefer self-documenting code (clear names + types) over any
comment.

- **JSDoc**: one-line summary, and only when the name and signature don't already
  make the purpose obvious. No `@param`/`@returns` that restate the types.
- **Inline comments**: avoid. The only ones worth keeping are single-line
  warnings about a genuine footgun — a constraint invisible from the code whose
  removal would cause a silent regression (a WebView API gap, a SQLite
  transaction boundary, a race with a late response, a privacy invariant). One
  line each; if in doubt, delete it.
- **No history in comments**: never "changed from X", "previously Y", checkpoint
  numbers, dates, or ticket refs. Git and `docs/status/implementation-progress.md`
  record the past.
- Remove stale, redundant, or narrating comments on lines you are already editing.

## Edits

- **Minimal and targeted.** Preserve existing behavior unless changing it is the
  point. Match the surrounding code's naming, error handling, and idiom.
- **Layout.** Spacing, indentation and line breaking come from the formatters:
  Prettier for TS/TSX/JS (`.prettierrc.json`), ruff format for Python
  (`ruff.toml`, pinned in `scripts/review/format-requirements.txt`) and Xcode's
  swift-format for Swift (`.swift-format`). Standard spacing (`a = b`,
  `{ x, y }`), width 100. Every TS/JS, Python and Swift file in the repo is
  formatted: after editing, run `npm run format` (or `npm run format -- <path>`),
  and the CI `format` job (`npm run format:check`) fails on any file that
  drifts. One statement per line comes from the formatters and one declaration
  per line from the `layout` lint rule. What is left to judgement: a blank line
  between top-level declarations and between the logical steps of a function
  body — keep those by hand.
- **Layout changes are their own commits.** Do not re-lay-out lines unrelated
  to a behaviour change; a readability pass is its own commit.
- **Use the existing API.** Read what actually exists (`trail skeleton`,
  `trail grep`) before calling it, and prefer it over writing a near-duplicate —
  `ApiError` / `ApiClientError`, `Store.atomic`, the zod contracts in `domain/`,
  `abortScope`. A plausible function name is not a function.

## Errors

- Throw specific errors with actionable messages: server code uses `ApiError`
  (with its status code) or a subclass; the client surfaces `ApiClientError`.
  Never `throw new Error('failed')`, never throw strings.
- `catch (error)` treats `error` as `unknown` and narrows it. No empty catch
  blocks; a deliberately ignored failure gets a one-line reason.
- Database writes that must succeed or fail together go through `Store.atomic`.
- Schema changes are a new entry appended to `db/migrations.ts` with the next
  version number — never an edit to an applied migration, never a
  `CREATE`/`ALTER` inside a `Store` method or route. A migration must work on
  the live ledger's existing rows; its test runs it on a database populated
  with the previous version's schema. Feature tables whose presence carries
  meaning (`recovery_quarantine`) or that exist only when a feature is
  configured create themselves where they are used. To change the shape of
  any lazily created table, first move its `CREATE TABLE IF NOT EXISTS` into a
  migration (so ledgers that already have it are adopted), then add the
  `ALTER` as a later migration — never widen the lazy `CREATE` or `ALTER` a
  table a migration does not own.

## Java, Swift and Python

Follow each platform's conventions (`camelCase` members, `PascalCase` types;
`snake_case` functions and variables and `UPPER_SNAKE_CASE` constants in
Python) with the same naming, structure and comment rules. Keep bridge payloads
in step with the TypeScript side that parses them, and validate them there with
zod.

## Before finishing

Check your own diff for: off-by-one, unhandled `undefined`/`null`/empty arrays,
leaked listeners, timers or database handles, missing cleanup on abort, races
with late responses, ownership checks on every `userId`/`groupId` path, and
imports that are missing or now unused. Then run `npx tsc --noEmit`,
`npm run lint`, `npm run check:architecture`, `npm run format:check` and the relevant Vitest files, including the tests you added for the change. If you could
not run them, say which and why.

**Be explicit about assumptions.** If a design choice could go either way, state
the one you made rather than leaving it implicit in the code.

## What enforces each rule

Each rule above, paired with what fails when it is broken. `lint` is
`npm run lint` (oxlint, `.oxlintrc.json`), `arch` is `npm run check:architecture`
(`scripts/review/architecture-rules.ts`), `format` is `npm run format:check`,
`tsc` is the CI typecheck; all four and `npm test` run on every PR. Rules that
predate a check keep their old violations in `scripts/review/*-baseline.json`;
a change may only lower those counts.

When you are corrected for a mistake whose row says _judgment only_, that is a
repeat: make it a check at the highest level that works (a type, an `arch` or
`lint` rule whose message names the fix, then a test), prove it fails on the
real mistake, and update the row in the same change. Drop a row once its
mistake can no longer be written.

| Rule | Enforced by |
| --- | --- |
| No single-letter names | lint `eslint(id-length)` |
| Spelled-out names, camelCase constants, `Schema` suffix, verb and predicate names | judgment only |
| File names by role; no `utils` / `helpers` / `common` | arch `architecture(file-naming)` |
| `strict` on | tsc |
| No `any` | lint `typescript(no-explicit-any)` |
| No non-null `!` | lint `typescript(no-non-null-assertion)` |
| No `as` to silence the checker; zod at every untrusted boundary | judgment only |
| Exhaustive `switch` over unions | lint `typescript(switch-exhaustiveness-check)` |
| `import type` for type-only imports | lint `typescript(consistent-type-imports)` |
| One-way layer dependencies; `domain/` imports no other layer | arch `architecture(layer-direction)`, `architecture(domain-purity)` |
| Shared contracts defined once in `domain/`, never a hand-copied interface on each side | judgment only |
| App file roles (component, hook, module); a hook file exports only hooks; native SDKs only in modules | arch `architecture(component-imports)`, `architecture(component-packages)`, `architecture(hook-imports)`, `architecture(hook-exports)`, `architecture(module-imports)` |
| Server features as routes, service, repository | arch `architecture(routes-boundary)`, `architecture(service-http-free)`, `architecture(routes-registered-by-app)`, `architecture(sql-in-repository)` |
| No circular imports | lint `import(no-cycle)` |
| At most three parameters | lint `eslint(max-params)` |
| No nested ternaries | lint `eslint(no-nested-ternary)` |
| No module-level `let` | lint `module-state(no-module-let)` |
| No module-level caches, counters or mutable collections | judgment only |
| No floating or misused promises | lint `typescript(no-floating-promises)`, `typescript(no-misused-promises)` |
| Hooks rules; no clock or randomness read while rendering | lint `react-hooks(rules-of-hooks)`, `react-hooks(exhaustive-deps)`, `react(purity)` |
| A calendar day or month comes from `seoulDate` / `bounds` (`domain/ledger.ts`); a UI test expects the date the app showed or saved | arch `architecture(clock-calendar-date)` (TS, Swift, Java) for a clock read cut into a day in the expression or through a name bound straight to it; a clock read passed on under another name (a parameter, a property) is judgment only |
| Tests and tooling never name a component's source file; import it or find it by what it renders | arch `architecture(component-path)` |
| Short single-purpose functions, flat control flow, one return shape | judgment only |
| Pure core, side effects at the edges; no argument or state mutation | judgment only |
| Money is integer won; sums stay exact | judgment only; ledger tests in `tests/domain/`, `tests/server/` |
| Cancellation through `AbortSignal` and `app/abort-scope.ts`; cleanup in `finally` or effect cleanup | judgment only |
| A script is an entry point or a library; one source of truth per setting | judgment only |
| No magic values, dead code or unused exports | judgment only |
| SQL is a literal with `?` binds | arch `architecture(sql-interpolation)`; Semgrep `speely.no-concatenated-sql` |
| No HTML from strings, no `eval` / `new Function` | arch `architecture(html-injection)`; lint `react(no-danger)`, `eslint(no-eval)`, `eslint(no-new-func)`; Semgrep `speely.no-raw-dom-html`, `speely.no-react-raw-html`, `speely.no-runtime-code` |
| `fetch` only in `app/api.ts` | arch `architecture(fetch-outside-api)` |
| Web storage only in the named storage modules | arch `architecture(web-storage)` |
| No `console` in `server/`; no `console.log` / `info` / `debug` in `app/`, `domain/` | lint `eslint(no-console)` |
| Server logs only through `server/telemetry/` | arch `architecture(direct-logger-call)`; `tests/server/server-logger.test.ts` |
| No `Math.random`, `RegExp` from data, `postMessage` to `'*'` | arch `architecture(insecure-random)`, `architecture(dynamic-regexp)`, `architecture(wildcard-post-message)` |
| No synchronous calls in `server/` outside start-up | arch `architecture(server-sync-io)` |
| No array indexes as React keys | lint `react(no-array-index-key)` |
| No suppression comments | arch `architecture(lint-suppression)` |
| Korean UI copy, English identifiers and logs | judgment only |
| What may reach Jev, redacted on both sides | `tests/server/jev-egress.test.ts` |
| What may be logged; the categorization log's exception | `tests/server/server-logger.test.ts`, `privacy-log.test.ts`, `categorization-log.test.ts` |
| Picking the log level | judgment only |
| Minimal comments, no history in comments | judgment only |
| Layout from the formatters | format; lint `layout(one-statement-per-line)`, `layout(one-declaration-per-line)` |
| Use the existing API over a near-duplicate | judgment only |
| No thrown literals or strings | lint `eslint(no-throw-literal)`, `typescript(only-throw-error)` |
| No empty `catch` | lint `eslint(no-empty)` |
| `ApiError` / `ApiClientError`, `Store.atomic` for writes that go together | judgment only |
| Schema changes appended to `db/migrations.ts`, run on the previous schema | `tests/db/migrate.test.ts`; never editing an applied one is judgment only |
| Java, Swift and Python layout | format (swift-format, ruff) |
