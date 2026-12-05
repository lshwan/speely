---
description: "Blind exploratory sessions: a clean-context Claude agent drives the real phone with random and hostile scenarios through a guarded `phone` command; how to run one, what the agent can and cannot see, the harness-side oracles, and how findings are triaged into deterministic tests."
---

# Blind exploratory sessions

The e2e, device and acceptance suites check the paths someone thought of. A blind session hands
the phone to a Claude agent that knows Speely only as a user would, and asks it to break the
app. The harness sets everything up, guards every action, watches with oracles the agent cannot
see, records the evidence, and always tears down.

The orchestrator runs sessions; workers don't.

## Running one

```sh
export CLAUDE_CODE_OAUTH_TOKEN=…        # from `claude setup-token`, or ANTHROPIC_API_KEY
SPEELY_PHYSICAL_SERIAL=<serial> npx tsx scripts/device/exploratory/run-session.ts \
  --model <model id> --budget-minutes 30 --max-turns 200 --max-budget-usd 20
```

- The three budgets bound the agent: minutes and turns are enforced by the harness, dollars by
  the claude CLI (`--max-budget-usd`). The run prints the agent's cost from its final result, or,
  when the harness stopped it first, says it was not reported and names the dollar cap as the bound.
- `--target staging` drives the phone against staging instead of a temporary server (Against
  staging, below). `infra/scripts/staging.sh` runs it as the run's last check.
- `npx tsx scripts/device/exploratory/check-prerequisites.ts` checks, read only, what a session
  needs before anything billable: `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY`, the `claude`
  CLI, the phone attached and ADB Keyboard on it.

- `--dry-run` does everything except touch the phone and launch the agent: it starts the
  server and its oracles, builds and removes the blind workspace, runs the daemon, sends one
  `phone wait 1` through it, and writes the report. Use it to check the harness.
- The phone must already hold the device suite's native-debug build. The session refuses any
  other build, and its refusal says how to build and install the right one; it never installs.
- The phone must also have [ADB Keyboard](https://github.com/senzhk/ADBKeyBoard)
  (`com.android.adbkeyboard/.AdbIME`) installed. It is the session keyboard: no clipboard strip,
  no learned or contact suggestions, nothing of the owner's. The session refuses a phone without
  it and never installs it. Installing it once is enough; the session enables it, and disables it
  again at teardown if it was off before.
- The agent's login comes from the token above, because the agent runs with a fresh home: it
  never sees your keychain, `~/.claude`, memory or plugins.
- Ctrl-C stops the session and still tears down. Before its first change to the phone, the
  session writes the owner's previous values (keyboard, settings, SMS grant, adb reverse mapping)
  to `phone-restore.json` in the report directory, and prints the recovery command then, since a
  second Ctrl-C, SIGKILL or a crash ends the harness with no chance to print anything later. A
  teardown step that fails to put the phone back prints it again, and so does a setup that ended in
  an error after its first change to the phone, as a precaution, since a change that failed halfway
  may have left its own undo unfinished. A refusal before any change (no `gcloud` login, say)
  leaves nothing to restore. Run it with the phone attached:

  ```sh
  npx tsx scripts/device/exploratory/restore-phone.ts reports/exploratory/<session>
  ```

  It puts every recorded value back, removes the pushed fixtures and any screenshot left on the
  phone, and grants the SMS permission back only after confirming capture is off. The adb reverse
  mapping goes last, with Speely stopped first, so the session's app never reaches the live beta. Once everything is restored it renames the file to
  `phone-restore.restored.json`, so a later run never overwrites settings the owner changed since.
  A new session refuses a phone that an earlier session's plan still waits on, or one still on the
  session keyboard: what it would save then is that session's values, not the owner's.

## What a session does

1. **Admits the phone** with the device suite's own guards: one physical phone
   (`SPEELY_PHYSICAL_SERIAL`), not an emulator, the installed app's built-in origin is the
   suite's `http://127.0.0.1:4183` (`installed-app-origin.ts`), and capture is off. It also
   refuses a phone where Speely has notification access.
2. **Starts a temporary server** on port 8797 (refused when anything answers there, and never
   4183), at `SPEELY_LOG_LEVEL=debug`, with a fresh ledger in `.cache/exploratory/<session>/`
   and the real Jev behind the non-production `TYPESAFE_API_KEY` from the environment (the session
   refuses to start without it). No mail provider, and no other provider key.
3. **Arms the production Cloud Logging watch** before the first phone action and polls it every
   30 s until teardown; a first read that fails refuses the session. Any production request whose
   user agent names the phone's model stops the session. Production 5xx, ERROR and `log.rejected`
   records are kept as hits. Each read reaches five minutes behind the newest entry it has seen,
   so a load-balancer entry ingested late is still caught, and after the phone is closed the
   watch keeps reading for five more minutes before the verdict: a phone request it finds then
   still fails the session. Teardown takes that long once the phone was redirected; a refusal
   before that ends at once.
4. **Maps only the session server**: `adb reverse tcp:4183 → tcp:8797`, and refuses when any
   other mapping exists.
5. **Isolates the owner's data**: revokes Speely's SMS permission for the session if it was
   granted, turns on Do Not Disturb, turns Samsung's edge panels off where the phone has that
   switch (`edge_enable`), clears the autofill service (Google, Samsung Pass) and the credential
   manager providers (`autofill_service`, `credential_service`, `credential_service_primary`) and
   checks they read back unset, switches the keyboard to the session keyboard, and checks every 5 s that
   capture is still off. Capture switched on stops the session. Once Speely is up, it copies a
   single space from Speely's WebView, so a paste or a clipboard preview shows nothing of the
   owner's; `summary.json` says whether the WebView accepted the copy (`clipboard`).
6. **Launches offline once**, on every session (`docs/process/device-runs.md`): Wi-Fi and
   mobile data off, launch, stop, launch, stop, restore. Which build was installed before
   cannot be read back, so it is never skipped.
7. **Builds the blind workspace**, pushes the fixtures to the phone, starts the recordings and
   the logcat watch, and launches the agent.
8. **Tears down**, always: closes the phone, stops the agent, the recordings, the watches and
   the server, puts the owner's keyboard back (and checks it is the default again), restores Do
   Not Disturb, the edge panels, the autofill and credential services, airplane mode, Wi-Fi and mobile data, rotation
   and fold state, checks capture is
   still off before giving the SMS permission back (it stays revoked otherwise, and teardown
   reports it), removes the pushed fixtures and any screenshot left on the phone,
   puts back the previous adb reverse mapping (the live beta's, if there was one), copies the
   evidence and deletes the workspace.

## Against staging

`--target staging` is the closing check of a staging run (`docs/process/environments.md`, A blind
session ends the run). It reads the staging origin and project from the same settings as the rest
of `infra/scripts/staging.sh`, and the full-access staging Resend key from
`SPEELY_ACCEPTANCE_RESEND_API_KEY`, which the staging step puts in that process's environment
only. What changes from a local session:

- **No temporary server and no adb reverse mapping.** The phone must hold the candidate's staging
  build (its built-in origin is staging); the staging step also checks its SHA-256 against the APK
  the phone step built, and refuses otherwise. The owner's reverse mappings are left alone.
- **Accounts.** Before the agent starts, the harness registers two synthetic accounts through
  staging's real mail flow, as the acceptance cases do: sign up at a fresh
  `delivered+blind-…@resend.dev` address, request email verification, read the link back from
  Resend, confirm. The brief lists their addresses and passwords, as a user who already signed up
  would know them. Teardown deletes them: signing in, or, when the agent changed the password,
  through staging's password-recovery mail (only a link mailed after its own request, asked for
  again once after the server's one-mail-a-minute limit, in case the agent had just asked). An
  address the agent deleted and signed up at again can't verify, so no recovery mail reaches it:
  `summary.json` lists it as `taken-over` rather than failing teardown, but only once a probe
  account at a fresh test address has received and used its own verification mail (then deleted),
  proving staging's mail is flowing; if the probe's mail does not come either, teardown fails with
  the mail path unproven. `down` removes a taken-over account with
  staging's ledger disks (staging drops their `prevent_destroy`, they are not on the kept list,
  and down fails while any disk is left). A Resend or server error still fails teardown. A shared
  ledger a session account owns is handed to a remaining member, and a deletion refused over
  another member's rows is retried once the other session accounts are gone. The agent may sign up more accounts; it has no way to
  read their mail, and the phone refuses typing any email address outside `@resend.dev`, an
  address in pieces (`kim@`, `@gmail.com`) and any other host name (`gmail.com`). After every
  type, tap or long-press it also reads every text field on Speely's page (not only the focused
  one, since an address can sit in a field that lost focus), and clears any whose text holds an
  address outside `@resend.dev` (typed over a selection, say), with a refusal. Fields it could not
  read leave the action done and noted, and the next tap or long-press waits for a successful
  read of Speely's page, refused until then; with another app in front nothing of Speely's is
  read, so that does not count. A field it cannot clear closes the phone. No mail leaves
  for a real inbox. Accounts it creates itself are not watched or deleted by the
  harness; they go when `down` destroys staging's database disk.
- **Server oracle**: staging's Cloud Logging, polled like the production watch (with the same
  ingestion-lag overlap and settle period): ERROR records, `log.rejected` and 5xx from the load
  balancer or the server, outside the categorization stream. An error-level entry the record
  parser has no shape for (a text stack on stderr, JSON without an event) is a hit too, named by
  its severity, resource type, log name and time only; its payload is never kept. A first read that fails refuses the
  session.
- **Ledger oracle**, read through staging's API with the session accounts' own sessions every
  30 s, never the database. What survives: every payload holds to the transaction contract
  (integer won within range), refunds link to their own purchase in the same ledger and never
  exceed it, ledger totals are exact, no retried save stored twice, and no transaction disappears
  while its ledger is still visible and its owner still a member. What doesn't: orphan rows and
  duplicate-link (alias) checks, which need tables the API never shows; the stored payload as
  stored, since the API rewrites refund fields; and ledgers only the agent's own accounts reach.
  When the agent changes a session account's password or deletes it, that account's view ends
  and is listed in `summary.json` (`ledgerViewsEnded`), not counted as a hit.
- **Phone and production oracles** are unchanged: crashes and ANRs from logcat, and the production
  watch (always `--project=speely`, since the staging script points gcloud at `speely-staging`).
- **Any oracle hit fails the session**, and so the run: here the hits are the gate, not just
  results. The exception is production's own 5xx, ERROR and `log.rejected` records, which come
  from real users' traffic: they are kept as hits but fail nothing. A phone request reaching
  production still does. The agent's findings start untriaged in `triage.json` (Triage, below), and
  `reports/staging-blind-session.json` names the session so the run's summary can say whether the
  release may be promoted.
- Card text stays the invented fixtures; nothing from `.orca/drops` enters a session.

Teardown puts the phone back before it removes the staging accounts (registered before the phone
is touched, for that reason; the removal needs only staging's API and Resend, not the phone), and
prints how long the removal may take: up to about four minutes an account when the agent changed a
password and the recovery mail has to wait out the server's limit. Staging's log watch then keeps
reading for five more minutes, so late records of the removal's own requests (the candidate's
deletion code) are still caught.

`infra/scripts/staging.sh blind` runs the step alone, on a staging that is up and a phone that
holds the candidate's build. `SPEELY_BLIND_MODEL` (default `claude-opus-5-5`),
`SPEELY_BLIND_BUDGET_MINUTES`, `SPEELY_BLIND_MAX_TURNS` and `SPEELY_BLIND_MAX_BUDGET_USD` override
the defaults. `--without-phone` skips it with the phone step.

## What the agent can and can't see

It runs in a fresh directory under the OS temp directory, refused when it overlaps the
repository or sits below any `CLAUDE.md`, `.claude`, `AGENTS.md` or `.git`. The directory holds:

- `BRIEF.md`: Speely as an app-store page would describe it, the goal, the rules, the budget
  and the findings format. No file names, endpoints, ports, test names or internals.
- `phone`: a self-contained client of the harness daemon, read-only so the agent cannot
  rewrite it.
- `fixtures/`: invented card texts, CSV in UTF-8, UTF-8 with BOM, UTF-16 and EUC-KR, and an
  XLSX, with mixed Korean and English, emoji, huge, zero and negative amounts and duplicates.
  Never `.orca/drops` or any real data.
- `FINDINGS.md`, which it writes, and `screens/`, where its screenshots land.

The agent is `claude -p` with `--restricted`, the tools Bash, Read, Write, Edit, Glob and Grep,
permission mode `dontAsk`, and harness settings that allow only `./phone` in Bash, reading the
workspace, and writing `FINDINGS.md` and `notes/`; WebFetch and WebSearch are denied. No MCP
servers, plugins, skills or slash commands. The CLI loads its built-in plugins even from a fresh
home and no launch flag turns them off, so the harness settings disable every built-in
plugin id the CLI binary carries (`enabledPlugins`; ids it does not know are accepted). A
built-in plugin a newer CLI adds loads, fails the blindness check, and needs its id added there. Its environment is an allow-list (PATH without the
repository's tools, locale, the Claude token) with a fresh `HOME` and `CLAUDE_CONFIG_DIR`:
`TYPESAFE_API_KEY` and every other secret stay behind.

**Blindness is proved, not assumed.** The phone daemon starts locked. The agent's init event
(cwd, tools, MCP servers, plugins, skills, model) is saved as `blindness.json` and judged:
any extra tool, a cwd other than the workspace, or any mention of the repository, the real
`~/.claude`, a `CLAUDE.md` or a memory file fails the session before a single phone action.

**The phone command** allows only: `screenshot`, `ui`, `tap`, `long-press`, `type`, `swipe`,
`back`, `home`, `rotate`, `fold`/`unfold` (reported as unsupported where the phone cannot),
`airplane on|off`, `relaunch`, `open` (bring Speely back to the front) and `wait`. Raw adb, shell,
installs, settings and other packages are refused. Screenshots and screen input are refused
while anything but Speely or the system file picker is in front, and screenshots and `ui` while
the picker shows anything but the session's folder (below). Screenshots and UI dumps are
also refused while any visible window (`dumpsys window`) belongs to something other than Speely,
the picker, the session keyboard or the status and navigation bars: an edge panel, a clipboard
preview, a toast, a system dialog. The agent is told only `blocked: overlay`; the action log
keeps the window names (`note`). An unreadable window list blocks too, and a visible window whose
header cannot be parsed is still judged by its package rather than skipped. A screenshot is taken in one shell on the phone: read the windows, capture to a file on the
phone, read the windows again. The image leaves the phone only when both reads are clean and
were less than two seconds apart (Android's shortest toast), as measured from the host; the file
is deleted after each screenshot either way. Permission prompts are off
limits on purpose: granting SMS access would let capture read real card messages. Swipes down
from the status bar are refused too. `ui` lists only those packages' elements. Text reaches the WebView through
Playwright's `insertText`, never the phone's shell; outside Speely only shell-safe ASCII can be
typed. Airplane mode also removes the adb reverse mapping, since USB would otherwise keep the
server reachable. Every request, refused ones included, is logged with its step number and
times.

**Owner-data injectors**, the system features that put the owner's data on screen in any app:

| Injector | How the session closes it |
| --- | --- |
| Autofill (Google, Samsung Pass) | `autofill_service` cleared, restored at teardown |
| Credential manager providers (passkeys, Google one-tap and Smart Lock go through it or autofill) | `credential_service` and `credential_service_primary` cleared, restored at teardown |
| Keyboard clipboard strip, learned and contact suggestions | The session keyboard |
| Samsung clipboard edge panel | Edge panels off; an open panel blocks screenshots |
| Smart text selection | Not closed: it suggests actions from the text already on screen only |

A phone whose setting holds a value the session could not write back verbatim refuses to start.

**What the guards do not cover**, for whoever runs a session to accept or prevent:

- A window shorter than the two window reads around a screenshot can be captured without being
  seen. Toasts last at least two seconds, so this leaves windows that live less than that,
  such as a heads-up that is dismissed at once or an animation's first frames, and anything
  whose window is listed late by `dumpsys window`.

- The screen recordings capture the whole screen, so a heads-up notification that gets past Do
  Not Disturb, or the launcher after `phone home`, is recorded. Recordings stay local and never
  reach the agent.
- The file picker can browse the phone's real storage. `ui` and screenshots are refused while it
  shows any label other than the fixture names, the picker's own words (English and Korean) and
  file sizes, dates and times, so a recent file, a drive root or the account's email blocks them.
  It passes only on positive proof: the picker's labels must be readable and name the session's
  folder or a fixture, so a failed UI dump, a picker beside another window, or a folder still
  loading blocks too. The labels are read once more after the capture, before the image leaves
  the phone, whenever either window read saw the picker. What the
  check cannot see: thumbnails without a name, labels that load after that read, and an owner's
  file that happens to share a fixture's name. Taps still work there, so a real statement can still
  be picked and opened in Speely, and its text then goes to the real Jev through the session
  server. Keep real statements off the test phone, or use one that holds none: this is required,
  not advice. The word list is a first guess: a picker that blocks inside the session folder names the
  count of unknown labels in the action log's `note`, never the labels; review the screen by hand
  and add its words to `file-picker-labels.ts`.
- The clipboard cannot be read back from adb. The session overwrites it through Speely's
  WebView, and records `clipboard: "not-confirmed"` when the WebView refused the copy; then a
  paste into a Speely field could still show the owner's clip, and a paste into the import box
  sends it to the real Jev. Clear it by hand before every session. Samsung's clipboard history lives in its keyboard and edge panel, both off for the
  session.
- Depending on the Android version, heads-up notifications can draw inside the status bar's
  window, which the overlay check allows. Do Not Disturb keeps them off, but an app allowed to
  break through Do Not Disturb could still show one. The recordings capture whatever is on screen regardless of the check.
- The edge-panel switch is read under the `edge_enable` key, unverified on every One UI version.
  Where it is missing the panel stays on, but an open panel is a visible window, so the overlay
  check still blocks screenshots while it shows.
- The overlay check knows the system bar window types (`STATUS_BAR`, `NAVIGATION_BAR`,
  `NAVIGATION_BAR_PANEL`, `WALLPAPER`); a phone that draws other always-on system windows blocks
  every screenshot until they are reviewed and added. The action log's `note` names them.

## Oracles

Harness-side, invisible to the agent, timestamped against the action log:

- **Server**: 5xx responses, ERROR records and `log.rejected` from the session server's debug
  log.
- **Phone**: capture switched on (which also stops the session), and Speely's crashes and ANRs
  from logcat, filtered on the phone (`-e` on Speely's
  package for the events buffer, `--uid` for the crash buffer), so other apps' lines never
  reach the host.
- **Ledger**, read straight from the temporary database every 10 s: every payload holds to the
  transaction contract (integer won within range), no orphan rows, refunds link to their own
  purchase and never exceed it, ledger totals are exact, no purchase saved twice within two
  minutes under another client id (a retried save), and no transaction disappears while its
  account and ledger remain (it checks data surviving relaunches).
- **Production**: the Cloud Logging watch above.

A failed read never ends a watch: the next poll still runs, and the gap is kept as a
`watch-failed` hit. A logcat that the phone refuses or that ends before teardown is a
`watch-failed` hit too, with its exit code and stderr kept. A session server that exits on its
own is a `server-exited` hit and stops the session.

**A session passes** only when setup and teardown succeeded, nothing stopped it, the agent
exited 0 or ran out of budget, the phone daemon had no harness error (an action log it could
not write closes the phone), and no oracle had a gap (`watch-failed`, `server-exited`). Oracle
findings (5xx, crashes, broken invariants) do not fail a local session: they are its results.
Against staging any hit fails it. The
harness exits 1 for a session that did not pass.

## Evidence

Under the ignored `reports/exploratory/<session>/`:

| File | What |
| --- | --- |
| `summary.json` | No secret values: the target's Jev key appears only as `present` or `absent`. For triage: each finding with its steps, the phone actions it cites and the recordings covering them; each oracle hit with the action that preceded it |
| `phone-restore.json` | The owner's phone values before the session, for `restore-phone.ts`; renamed `phone-restore.restored.json` once they are back |
| `action-log.jsonl` | Every phone request: step, times, words, outcome, output |
| `agent-transcript.jsonl`, `agent-stderr.log`, `agent-plan.json` | The agent's stream-json transcript, its stderr, and the command line with the environment's keys |
| `blindness.json` | The verdict on the init event and what the session loaded |
| `FINDINGS.md`, `screens/`, `notes/` | Copied from the workspace before it is deleted |
| `recordings/` | Raw H.264 chunks under screenrecord's 3-minute cap (play with VLC or `ffplay`) |
| `server.log` | The session server's debug records |
| `oracle-hits.jsonl`, `production-watch.jsonl` | Hits as they were found |
| `staging-watch.jsonl` | Staging's Cloud Logging hits, against staging |
| `triage.json` | One entry per agent finding, its verdict and note (Triage, below) |
| `logcat-speely-events.txt`, `logcat-speely-crash.txt` | Speely's logcat lines |
| `logcat-speely-events.stderr.txt`, `logcat-speely-crash.stderr.txt` | What logcat itself reported, for a watch gap |

The temporary ledger stays in `.cache/exploratory/<session>/ledger.sqlite` for triage; a staging
session has none, since staging's database is destroyed with it.

## Triage

A repo-aware agent takes `summary.json` and works each finding and oracle hit:

1. Reproduce it as a deterministic test before any fix: a Vitest or e2e test when it lives off
   the phone, a device spec when it needs the phone. Synthetic data only.
2. The test fails on `dev`; the fix makes it pass, through the normal worker and review loop.
3. A finding that cannot be reproduced is recorded as such, with what was tried.

Triage is recorded in the session's `triage.json`: each agent finding starts `untriaged`, and
whoever triages it sets `verdict` to `confirmed-defect`, `not-a-defect` or `cannot-reproduce`, and
`note` to why (the reproducing test, or what was tried). A verdict without a note still counts as
untriaged. For a staging session,

```sh
npx tsx scripts/device/exploratory/check-triage.ts [reports/exploratory/<session>]
```

exits 0 only when the session passed, `triage.json` lists exactly the findings in `summary.json`
(none dropped or renamed), and every one is triaged with none a confirmed defect;
without an argument it reads the latest staging session from `reports/staging-blind-session.json`.
Until then the release is not promotable. A confirmed defect blocks it like a failed case, until a
new run passes with the fix.

The blind agent never sees code, tests, fixes or earlier findings: each session starts from the
same brief.
