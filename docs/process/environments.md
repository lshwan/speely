---
description: "The three environments — local development, staging (GCP project speely-staging, its billable resources created per test and destroyed after) and production (GCP project speely, speely.app) — what each is for, what data it may hold, and the staging test scope and rules."
---

# Environments: local, staging, production

|                | Local development                                   | Staging                                         | Production                              |
| -------------- | --------------------------------------------------- | ----------------------------------------------- | --------------------------------------- |
| Where          | This Mac                                            | GCP project `speely-staging`                    | GCP project `speely`, `speely.app`      |
| Lifetime       | Always available                                    | Exists only during a staging test               | Always on                               |
| Data           | Synthetic; the user's own beta ledgers (see below)  | Synthetic only                                  | Real users' ledgers                     |
| Secrets        | None needed, or local test values                   | Staging's own keys for the same services        | Production secrets in Secret Manager    |
| Jev            | Real Jev (Typesafe), non-production key             | Real Jev (Typesafe), staging key                | Real Jev                                |
| Who changes it | Workers and the orchestrator                        | The orchestrator, after the infra PR merges     | The orchestrator, after a PR merges     |

## Local development

Everything that runs on this Mac.

- **Dev servers:** `npm run dev:server` (API on `127.0.0.1:8787`, ledger `.data/speely.sqlite`; reads card text with the real Jev and refuses to start without a non-production `TYPESAFE_API_KEY`) and `npm run dev` (web on `127.0.0.1:5173`).
- **Local beta:** `npm run beta:local` serves the built app on `127.0.0.1:4180`, ledger `.data/local-beta.sqlite`; it too needs a non-production `TYPESAFE_API_KEY`.
- **The user's physical beta:** the server on port `4183` with `.cache/physical-beta.sqlite`, used by the S24 install. It holds the user's live data. Agents never touch it.
- **Tests:** Vitest, Playwright and `npm run test:postgres` start their own servers on test ports with temporary databases. Every Jev-backed server a harness starts (Playwright e2e, the device and iOS suites, exploratory sessions, the local acceptance server) reads card text with the real Jev through a non-production (staging or dev) `TYPESAFE_API_KEY` from the environment, and the run refuses to start without one; there is no synthetic Jev. Only synthetic text is sent. The device suite's second server (`tests/device/helpers/test-server.ts`, for the real-statement import and backup restore) stays keyless on purpose, so the user's statements never reach Jev. Some e2e specs still replace the Speely API's Jev answers in the browser, for fault paths and for screen flows that need a fixed answer. Vitest never reaches the network: its tests inject Jev doubles. The Android device suite (`npm run test:device`, see `device-runs.md`) and the iOS simulator suite (`scripts/device/ios/ios-suite.ts`) run against temporary local servers, never against staging or production.
- **CI:** the self-hosted runner on this Mac runs the same checks on every PR.

Local proves the code: logic, UI flows, the native shells against a local server. It cannot prove the cloud setup: Terraform, VM boot, the load balancer, HTTPS, Cloud Logging, the backup bucket.

## Staging

A short-lived copy of production in its own GCP project, `speely-staging`, built from the same `infra/` Terraform with separate state. It mimics all of production's infrastructure and every third party: Jev (Typesafe), Resend mail, and DNS with a managed HTTPS certificate. Everything billed by the hour exists only for the length of one staging test; a few slow-to-create, near-free resources stay between tests.

### The acceptance test (인수테스트)

A staging run is Speely's acceptance test. When every check passes, the app and the server are deployable to production without a known bug or issue. A failure blocks the release until it is fixed and the run passes again.

- **The release candidate is what's tested.** Staging runs the exact server image (by digest) and the exact app builds (web bundle, Android APK, iOS build) that would ship. Production then receives those same artifacts, promoted, never rebuilt. A change after the run needs a new run.
- **Every user-facing feature is covered.** Each feature in `docs/features/` and each MVP flow in `docs/status/mvp-plan.md` maps to at least one acceptance case run against staging, on the web (desktop and mobile) and on a real phone. A feature without an acceptance case is a gap to fill before the release.
- **iOS: not yet gated on staging; tracked as the ios-acceptance unit.** Until it lands, the web (desktop and mobile) and Android phone cases gate a staging run, and the iOS rows in `tests/acceptance/coverage-map.md` stay open.
- **Receiving an SMS needs a forged input; covered locally by `tests/device/capture.spec.ts`, with its server path covered by P05.** The RECEIVE_SMS permission around it is a staging phone case ([P17]).
- **The run's order.** `infra/scripts/staging.sh run` goes up on the image production runs now, then runs previous (the upgrade seed), switch (to the candidate), upgraded, provision, edge, seed, acceptance (the web cases), phone (the Android cases), operations, reboot, cutover and logs, then down. The phone step is required: it needs the test phone attached by USB and named by `SPEELY_PHYSICAL_SERIAL`, and fails the run without it. Only `--without-phone` skips it, and the run then ends as NOT an acceptance pass. The logs step fails on any ERROR record, any `log.rejected`, and any 5xx the load balancer or the server answered since the run started, at any severity: a 5xx answered to the phone's native requests is caught there. Only the load balancer's answers while a step takes the server down on purpose (up, the switch to the candidate, reboot, cutover and the logs step's own restart, recorded as planned outages) are excused.
- **The design model is production's file.** The up step copies the same `.models/` file production runs to the staging VM's data disk over IAP and installs it only after its SHA-256 matches, as `infra/README.md` describes for production. The suite checks that a signed-in account is served it.
- **Fault injection stays local, on the same commit.** Response loss, retries, conflicts, outages and limits are covered by the local suites, not by staging. They are part of the gate all the same: CI, the Android device suite (`npm run test:device`) and the iOS simulator suite (`scripts/device/ios/ios-suite.ts`) must have passed on the exact commit the candidate was built from, and the staging run refuses to start otherwise, before it creates anything, naming each missing pass and the command that produces it. There is no override. The candidate's commit is the one its image's `SPEELY_RELEASE` records. CI counts as passed when the check workflow's latest push run on that commit passed every job (a pull request's run tests a merge, not the commit). The two device suites run on the user's Mac, so each full run records its outcome on its commit in the clone's git common directory, shared by every worktree: commit, suite, outcome and time only, the latest run replacing earlier ones. A run from a tree that differs from the commit, or a narrowed, interrupted or skipping run, records nothing (`infra/README.md`, 같은 커밋 게이트). Staging covers each feature's real end-to-end path.
- **The upgrade is rehearsed.** Real users arrive with the previous release's app and data, not an empty database. The run first stands staging up on the image production runs now and seeds it with synthetic data through the previous release's app builds. Then it switches to the candidate image and runs every case on that data. It also runs the previous release's installed app against the candidate server, since users update the app later than the server. A migration, an older client or existing data that breaks is a failure like any other. The previous release is the commit production's image was built from, as its `SPEELY_RELEASE` build argument records; its digest is read from production's registry, read only, and the previous app builds are built from that commit. Production is promoted from `main` and candidates come from `dev`, so that commit only has to exist in the repository, not be an ancestor of the candidate. The seed is a set of acceptance cases run against the previous release with their accounts kept, from that release's own tree so each case matches the screens it drives (a release older than the rehearsal's case list is driven by the candidate's cases, and the run says so), and what the API shows of those accounts, through the sessions that read it before the switch, must still be there after it, every record list at the same count (`infra/README.md`, 업그레이드 리허설). Data that lives only on a device (encrypted drafts, the offline outbox) is not yet carried across the upgrade, and W17's pattern contributions are not seeded: they can't be read back through the seeded accounts, and kept they would change later W17 hints.
- **Both phone shapes.** The phone cases run on the Fold both folded and unfolded, each a full pass.
- **A blind session ends the run.** After the cases, a blind exploratory session (`docs/process/exploratory-sessions.md`) drives the phone against staging. Every finding is triaged before promotion: a confirmed defect blocks the release like a failed case.
- **Pass means all of it.** Every case passes, and the logs, backups and teardown checks pass too. Nothing is skipped or marked "known failure". A flaky case is a defect to fix, not to rerun until it's green.
- **Not built yet.** The folded and unfolded passes and the closing blind session are requirements the run does not carry out yet; iOS is the open item above. Until each lands, a staging run passes only the parts it runs and is not a full acceptance pass.

### Rules

- **Create, test, destroy everything billable; keep the named list.** A staging test applies the infrastructure into `speely-staging`, runs the tests, then destroys every resource except the kept list: the Certificate Manager certificate, its DNS authorization and certificate map for `staging.speely.app`; the staging Cloud DNS zone and the NS delegation in production's zone; the Artifact Registry repository; and the Secret Manager secret slots, emptied of their values (the up step writes them again each run). They take 10–30 minutes to recreate (the certificate above all) and cost about $0.21 a month together (`infra/README.md`, 스테이징). Everything else goes, above all what is billed by the hour: both VMs, their disks, the load balancer, the static IP, Cloud Router and NAT, the backup bucket. The teardown ends with a check that nothing billable and nothing outside the kept list is left, and the test isn't finished until that check passes.
- **A full teardown now and then.** `infra/scripts/staging.sh down --all` also destroys the kept list and removes the delegation, leaving an empty project that costs nothing. Run it about monthly, after changing the certificate or DNS Terraform, and before abandoning staging, so that the next run proves certificate and DNS issuance from an empty project again.
- **Never production.** Staging changes are never applied to the `speely` project. Before and after the first staging cycle of an `infra/` change, the production `terraform plan` shows no changes.
- **Same infrastructure and third parties as production.** Nothing in staging is stubbed. Jev calls go to Typesafe, mail goes through Resend, and the site is served at `staging.speely.app` with a Google-managed certificate, as production is at `speely.app`. A difference from production is a defect to fix, unless this document names it.
- **No production data or secrets.** Staging holds only synthetic accounts and data. Card text sent to Jev is synthetic, never the user's real statements. Staging uses its own keys for each third party. A production secret value is never read or copied into it.
  - The operator provides each staging key to the up step through an environment variable, `SPEELY_STAGING_TYPESAFE_API_KEY` and `SPEELY_STAGING_RESEND_API_KEY`, or, when one is unset, the macOS Keychain (`infra/README.md`, 스테이징). The up step stores them in staging's Secret Manager without echoing them, and stops before creating anything if one is missing. The staging Resend key needs full access: the server sends with it, and the acceptance step passes it to the suite (as `SPEELY_ACCEPTANCE_RESEND_API_KEY`, in that process's environment only) to read the verification and recovery mail back from Resend. The acceptance step stops before any case runs if the key is missing.
- **DNS.** `speely.app` is delegated to production's Cloud DNS zone, so `staging.speely.app` starts there: the up step adds one NS record to it, delegating `staging.speely.app` to a zone in `speely-staging`. The record stays between runs with the zone it points to, and only the full teardown removes it. Staging's own A and certificate records then live in that zone, managed by the same Terraform as production's. No other production DNS record is touched.
- **Production's protections stay.** `prevent_destroy` and the other guards stay in force for production; staging turns them off its own way.
- **Load tests** run on staging only, never on production without the user's explicit approval.
- **Cost.** The README in `infra/` estimates the cost of one cycle. Hourly billing exists only while staging is up; the kept list costs about $0.21 a month until `down --all` removes it.

### Scope of a staging test

Every staging run covers:

1. **Provisioning** (from an empty project after a full teardown, otherwise from the kept list): first boot, secret fetch, the database VM's first initialisation.
2. **The edge:** DNS and the managed certificate for `staging.speely.app`, HTTPS through the load balancer, the HTTP to HTTPS redirect, security headers, the web app and its service worker, health.
3. **The app over the real network:** sign-up, email verification, sign-in with a synthetic account, a transaction save, and an import and categories through real Jev with synthetic card text. Session and CSRF cookies go through the load balancer.
4. **Operations:** a backup run, a restore of that backup from the staging bucket with its contents verified, the privacy-log upload.
5. **Logs** in staging's Cloud Logging: severity parsed, load balancer and server records joined by one trace, no `log.rejected`, no unexpected ERROR records, no 5xx outside the planned outages, the server error metric counting, and the anonymous categorization log written to its own bucket only. Beyond those checks, every acceptance case, passing or failing, web and phone, is traced from the records alone: its requests, the `info` checkpoints its flow passed and its outcome must match what the case did, and the phone's requests must be identifiable as the phone (`.claude/rules/device-cloud-logs.md`). A case whose flow the records cannot show fails the acceptance test like any other defect.
6. **Reboot:** reset the app VM; the service comes back and the data persists.
7. **Teardown:** destroy everything but the kept list, empty the kept secret slots, then check that nothing billable and nothing outside the kept list remains. The full teardown also destroys the kept list and the delegation.

It also covers:

- **A Postgres cutover rehearsal.** Seed the staging SQLite ledger with synthetic data through the app. Then run the cutover in `infra/README.md`: stop, last SQLite backup, copy to Postgres, switch `ledger_database = "postgres"`, reboot. Verify the same data through the API, then a `rotate-postgres` backup and its restore. Where staging shows the runbook is wrong, the runbook is fixed.
- **A real phone against staging.** A native debug build pointing at the staging URL runs on a test phone (the Fold, SM-F971N): sign-in, then one transaction. The build refuses any origin but the staging URL, and no `adb reverse` is involved. It signs the phone out.
- **Real email delivery** through Resend from a staging sender, using the staging key, to a Resend test recipient. No mail goes to a real person's inbox.

Not covered by staging: app-store builds, and anything that needs real user data. Jev accuracy is measured by the evals in `experiments/`, not by staging.

## Production

The live service: the GCP project `speely`, served at `speely.app`. It holds real users' ledgers and the production secrets.

- **Changes:** only through merged PRs. A release, a new server image or app build, ships only after it passed the staging acceptance test. After an `infra/` PR merges, the orchestrator runs `terraform plan`, reads it, and applies only what the PR intends. A change to the VM's `user-data` needs one app VM reboot to take effect.
- **Tests:** none run against production. Device runs and tests never point at it (`device-runs.md`). After a change, the orchestrator only checks health, backups and logs.
- **The user's call:** deleting production data or accounts, load tests against production, the Postgres cutover, and deployments outside a merged PR.
- **Watch:** a device run watches production's Cloud Logging for stray phone traffic, 5xx, ERROR and `log.rejected` records (`.claude/rules/device-cloud-logs.md`).
