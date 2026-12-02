# Acceptance suite

The staging acceptance test (`docs/process/environments.md`, "The acceptance test"). It runs against a deployed base
URL with what a real client has: the web UI, the HTTP API, the installed Android app and the iOS app on a simulator. It uses no local server,
proxy or database access. `coverage-map.md` maps every feature and MVP flow to its cases.

Pass means every case passed once. Retries are off, with one exception below: an iOS case whose XCUITest stalled
runs once more, at most 2 such cases per run, and the run prints which. `test.only` fails the run, and Playwright
never reruns a case, so any other flaky case fails it too.

## Inputs

| Variable                           | Used by                 | Value                                                                                                                                                                                                                                                  |
| ---------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SPEELY_ACCEPTANCE_BASE_URL`       | everything              | The deployment, e.g. `https://staging.speely.app`. Production (`speely.app`, `www.speely.app`) is refused, as is anything with a path, query or credentials. Plain HTTP is accepted only for `http://localhost:<port>`, the local verification server. |
| `SPEELY_ACCEPTANCE_RESEND_API_KEY` | a deployment            | A Resend key that can read sent mail (full access). [W04] reads the verification and recovery mail the deployment sent through Resend.                                                                                                                 |
| `SPEELY_ACCEPTANCE_MAIL_OUTBOX`    | local verification only | The outbox file the local server writes instead of sending mail.                                                                                                                                                                                       |
| `SPEELY_PHYSICAL_SERIAL`           | phone cases             | The test phone's serial (`adb devices`). It's required: the suite never picks a phone itself.                                                                                                                                                          |
| `SPEELY_ADB`                       | phone cases             | Optional path to `adb`.                                                                                                                                                                                                                                |
| `SPEELY_RUBY`                      | iOS cases               | Optional path to a Ruby with the `xcodeproj` gem, for the iOS test-target setup, as the local iOS suite takes it.                                                                                                                                      |

## Running it against staging

A staging run (`infra/scripts/staging.sh`) runs the web cases as its `acceptance` step, the phone cases as its required `phone` step (the test phone attached by USB, `SPEELY_PHYSICAL_SERIAL` set; only `--without-phone` skips it, and that run is not an acceptance pass), and the iOS cases as its required `ios` step. It passes staging's own Resend key, which must have full access, as `SPEELY_ACCEPTANCE_RESEND_API_KEY`. To run them by hand:

```sh
# Web, desktop and mobile projects
SPEELY_ACCEPTANCE_BASE_URL=https://staging.speely.app SPEELY_ACCEPTANCE_RESEND_API_KEY=<key> npm run test:acceptance

# Phone: build the debug app with the staging URL built in, install it, run the phone cases
SPEELY_ACCEPTANCE_BASE_URL=https://staging.speely.app npm run acceptance:android-build
SPEELY_PHYSICAL_SERIAL=<serial> npm run acceptance:android-install
SPEELY_ACCEPTANCE_BASE_URL=https://staging.speely.app SPEELY_ACCEPTANCE_RESEND_API_KEY=<key> \
  SPEELY_PHYSICAL_SERIAL=<serial> npm run test:acceptance:phone

# iOS: build the app with the staging URL built in on its own simulator, then run the iOS cases
SPEELY_ACCEPTANCE_BASE_URL=https://staging.speely.app SPEELY_ACCEPTANCE_RESEND_API_KEY=<key> npm run test:acceptance:ios
```

Results go to `reports/acceptance-results.json`, `reports/acceptance-phone-results.json` (a staging run's `phone` step runs the phone cases once folded and once unfolded, confirming the shape before and after each pass with `scripts/device/android/set-phone-shape.ts`, and labels the reports `acceptance-phone-results-folded.json` and `-unfolded.json`; on a phone that cannot fold it runs them once, labelled `acceptance-phone-results-one-shape.json`, and the run says the folded and unfolded layouts went uncovered) and `reports/acceptance-ios-results.json`, and the iOS build logs to `reports/acceptance-ios/<run>/`. Traces, screenshots and the phone's
screen on a failure go to `test-results/`; a labelled phone run keeps its own under `test-results/acceptance-phone-<label>/`, so the unfolded pass does not empty the folded pass's.

The phone cases fail on the app's page errors and console errors, as the web cases do, but the app's API calls are
native (CapacitorHttp) and out of the page's sight: a 5xx answered to the phone is caught by the staging run's `logs`
step, which fails on any 5xx the load balancer or the server answered in the run, not by the case. For the same reason
a phone case's `phone-rate-limited` counts, and its failure on a 429, cover the WebView's page and static loads only.

The phone run's global setup refuses to start unless the installed app's built-in API origin is the URL under test,
so a build for another server, or one that would need `adb reverse`, never runs a case. It also refuses an emulator.
When the run ends, the app is left signed out. [P16] removes the design model the phone has installed, then has the app download the whole file (about 640 MB)
from the deployment and design the diary on the phone. It runs in its own project after every other phone case and
adds about 25 minutes to a staging cycle; when an earlier phone case fails, Playwright reports it as not run, and the
run has already failed. Run the phone cases on a test phone (usually the Fold), whose installed model may be replaced.
[P07] puts the phone in airplane mode to save a record offline and
turns it off again, so the phone must be attached by USB and not already in airplane mode.

### The iOS cases

The iOS global setup (`helpers/ios-global-setup.ts`) needs macOS with Xcode and the iOS 18.3 simulator runtime. It
creates the `Speely_iOS_Acceptance` simulator (iPhone 16) if it is missing, erases and boots it, and builds this
checkout's iOS app once with the URL under test as its API origin and nothing else changed, as the phone build is.
It refuses a build that names any other origin, and only an HTTPS deployment is accepted. Each case then installs
that build on a clean app (uninstalled, keychain reset), runs one XCUITest from `ios/App/SpeelyUITests/` as an
account the case created (its address and password reach the test through `TEST_RUNNER_` variables), and reads
what the test left back through the API. A case whose XCUITest does not pass fails, with the `.xcresult` and the
xcodebuild log under `test-results/`. The one exception is a stall: when XCTest's 11-minute allowance runs out, that overrun is the
only failure and the xcodebuild log shows XCTest giving up waiting for the app to go idle at least 3 times, or
xcodebuild's wall clock runs out (the rule the local iOS suite shares, `scripts/device/ios/xcode-test-verdict.ts`), the case runs once more on a clean app with fresh accounts and records an `ios-stall-retry`
annotation in `reports/acceptance-ios-results.json`; a failed assertion is never retried, and a second stall fails the case.
Every attempt that did not pass has its log and zipped `.xcresult` bundle attached to the case. The run ends with a line naming how many
cases retried and which, and fails when more than 2 did: a release that stalls that often is investigated, not
passed. The simulator's software keyboard stalled 1–5 of the 31 cases in each of three full runs of the local iOS suite on the
shared Mac (`docs/validation/ios-validation.md`). The suite turns the
keyboard's autocorrection, prediction and tutorials off when it boots the simulator, which may prevent it;
the retry is the bound either way. When the run ends the simulator is erased again, so no session or synthetic
data stays on it. The app's API calls are native, as on the phone, so a 5xx answered to them is caught by the
staging run's `logs` step. The cases take about an hour; the first clean native build compiles llama.cpp and adds
to that. Don't run the local iOS suite (`scripts/device/ios/ios-suite.ts`) at the same time: both build into
`ios/App` and `.cache/ios-build`.

### What staging must provide

- The Android app's origin `https://localhost` and the iOS app's `capacitor://localhost` in `SPEELY_ORIGINS`, as
  production has them.
- The design model file installed on the server, as production has it (the staging up step installs it from
  `.models/`), so [W01] can check that a signed-in account and a native download ticket are served it.
- Real Jev (`TYPESAFE_API_KEY`) and Resend with a staging sender.
- The model download budget production uses. Every model GET reserves the whole file (about 640 MB), however few
  bytes it asks for. [W01] downloads in the `desktop` project only (two reservations) and [P16] downloads the whole
  file once: three reservations for a run of both suites, two for the web alone. Under the default 8 GiB monthly
  budget (thirteen reservations), four full runs fit on one deployment; the fifth fails [W01] or [P16] with 429
  until the month turns.
- The rate limits production uses. The suite waits for the per-address budget before each case and honours
  `Retry-After`, so it passes under them, just more slowly.

## Synthetic data and clean-up

- Card and statement text is synthetic (`helpers/synthetic-card-text.ts`): the only text sent to the real Jev. The
  suite never reads `.orca/drops/`.
- Each case creates its own accounts. Against a deployment, their addresses are Resend test recipients,
  `delivered+acceptance-<uuid>@resend.dev`. Resend accepts mail to them and delivers it to no inbox. [W04] completes
  email verification and password recovery with the token from the link the deployment mailed, read back through
  Resend's API, after checking the link points at the URL under test.
- After each case, pass or fail, every account it created and didn't delete itself is deleted through the API,
  signing in with each password the case gave it (a case records a new password before it submits one). An account
  the deployment refuses to delete fails the case.
  The account's shared-ledger records go with it. A re-run on the same deployment starts from nothing the last run
  left. [W17]'s pattern hint uses an amount no other case uses, and its consenting accounts' contributions are
  deleted with them.

## Each case's records

Every case, passing or failing, must be traceable from staging's logs alone (`.claude/rules/device-cloud-logs.md`).
Each case annotates its result, in the JSON report under `reports/`, with the trace ids the deployment answered its
browser and API requests with (`web-trace-ids`), the ids of the accounts its clean-up signed in to (`created-ids`)
and, on the phone, the phone's model (`phone-model`). Nothing new is sent to the server. An iOS case's own sign-ins
and read-backs keep their traces and the id of the account its XCUITest used, and the app's requests are found through
that account. [I04] signs its account up through the API before the app deletes it, so it knows the id. The
simulator's user agent names no model, so an app request that names no account (a refusal before the XCUITest signs
in) is not found; its 5xx and ERROR records are still caught by the `logs` step.

After the staging check steps, whether they passed or failed and before down, `infra/scripts/staging.sh` runs
`scripts/operations/staging/acceptance-test-logs.ts`, so a failing case gets its records too. It reads staging's records
over the run and selects each case's by those ids: its traces, the accounts they and its clean-up name, and staging
load-balancer requests naming the test phone, inside the case's window; never by the window alone. It writes them to
`reports/acceptance-test-logs/<run start>/<case>.jsonl`, attaches that file to the case's result in the report, and
rebuilds each request (load balancer, route, status, latency, checkpoints in order) into `flows.json`. A case whose
flow has a gap (a state change or refusal without its checkpoint, a request only one side logged, a trace with no
records, or no records at all) is listed as `DEFECT` and fails the run, as does any request naming the test phone in
production's load-balancer logs, which are counted and never copied. A checkpoint missing on a request the upgrade
rehearsal's previous release answered (its records' `runtime.release` names that commit) is listed apart, as one that
server never logged, and fails nothing: the tracer holds the candidate's server to its own checkpoints only. Every
other gap of the previous release's cases still fails the run.

Each case waits, before it starts, for room in two per-address budgets its browsers share: the anonymous 180 requests
a minute, and the 20 a minute of `/api/account/deletion-result`, which every signed-in web app calls on its own as it
checks its devices' erasure receipts.

## Verifying the suite locally

Staging may not be up. The suite can run against a production-mode server on this Mac (`NODE_ENV=production`, a
temporary database, the built web app, the real Jev behind a non-production `TYPESAFE_API_KEY` and a mail outbox in
place of Resend; without the key it refuses to start):

```sh
TYPESAFE_API_KEY=… npm run acceptance:local-server   # needs .models/ with the design model; prints the run command
SPEELY_ACCEPTANCE_BASE_URL=http://localhost:4297 SPEELY_ACCEPTANCE_MAIL_OUTBOX=<printed path> npm run test:acceptance
```

That proves the cases, the production build, the security headers, the service worker and the mail token flow work
together. It doesn't prove the cloud edge (TLS, redirect, load balancer), reading mail from Resend, or the
phone and iOS cases: those need a staging run. The phone and iOS cases refuse a loopback URL.
