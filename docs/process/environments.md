---
description: "The three environments — local development, staging (GCP project speely-staging, created per test and destroyed after) and production (GCP project speely, speely.app) — what each is for, what data it may hold, and the staging test scope and rules."
---

# Environments: local, staging, production

|                | Local development                                   | Staging                                         | Production                              |
| -------------- | --------------------------------------------------- | ----------------------------------------------- | --------------------------------------- |
| Where          | This Mac                                            | GCP project `speely-staging`                    | GCP project `speely`, `speely.app`      |
| Lifetime       | Always available                                    | Exists only during a staging test               | Always on                               |
| Data           | Synthetic; the user's own beta ledgers (see below)  | Synthetic only                                  | Real users' ledgers                     |
| Secrets        | None needed, or local test values                   | Test values made for staging                    | Production secrets in Secret Manager    |
| Jev            | Synthetic Jev, or real Jev only when a run asks     | Synthetic Jev                                   | Real Jev                                |
| Who changes it | Workers and the orchestrator                        | The orchestrator, after the infra PR merges     | The orchestrator, after a PR merges     |

## Local development

Everything that runs on this Mac.

- **Dev servers:** `npm run dev:server` (API on `127.0.0.1:8787`, ledger `.data/speely.sqlite`) and `npm run dev` (web on `127.0.0.1:5173`).
- **Local beta:** `npm run beta:local` serves the built app on `127.0.0.1:4180`, ledger `.data/local-beta.sqlite`.
- **The user's physical beta:** the server on port `4183` with `.cache/physical-beta.sqlite`, used by the S24 install. It holds the user's live data. Agents never touch it.
- **Tests:** Vitest, Playwright and `npm run test:postgres` start their own servers on test ports with temporary databases. The Android device suite (`npm run test:device`, see `device-runs.md`) and the iOS simulator suite (`scripts/device/ios/ios-suite.ts`) run against temporary local servers, never against staging or production.
- **CI:** the self-hosted runner on this Mac runs the same checks on every PR.

Local proves the code: logic, UI flows, the native shells against a local server. It cannot prove the cloud setup: Terraform, VM boot, the load balancer, HTTPS, Cloud Logging, the backup bucket.

## Staging

A short-lived copy of production's infrastructure in its own GCP project, `speely-staging`, built from the same `infra/` Terraform with separate state. It exists only for the length of one staging test.

### Rules

- **Create, test, destroy.** A staging test applies the infrastructure into `speely-staging`, runs the tests, then destroys every resource. The teardown ends with a check that nothing billable is left (instances, disks, addresses, forwarding rules, buckets, secrets), and the test isn't finished until that check passes. The empty project stays and costs nothing.
- **Never production.** Staging changes are never applied to the `speely` project. Before and after the first staging cycle of an `infra/` change, the production `terraform plan` shows no changes.
- **No production data or secrets.** Staging holds only synthetic accounts and data. Its secrets are test values made for staging. A production secret value is never read or copied into it.
  - The staging Resend key is its own key. The operator provides it to the up step through `SPEELY_STAGING_RESEND_API_KEY`, and the up step stores it in staging without echoing it.
- **Synthetic Jev.** Staging uses the synthetic Jev stub, so no card text or real provider call is involved.
- **Production's protections stay.** `prevent_destroy` and the other guards stay in force for production; staging turns them off its own way.
- **Load tests** run on staging only, never on production without the user's explicit approval.
- **Cost.** The README in `infra/` estimates the cost of one cycle. Billing exists only while staging is up.

### Scope of a staging test

Every staging run covers:

1. **Provisioning from an empty project:** first boot, secret fetch, the database VM's first initialisation.
2. **The edge:** HTTPS through the load balancer, the HTTP to HTTPS redirect, security headers, the web app and its service worker, health.
3. **The app over the real network:** sign-up, email verification, sign-in with a synthetic account, a transaction save, an import with the synthetic Jev, categories. Session and CSRF cookies go through the load balancer.
4. **Operations:** a backup run, a restore of that backup from the staging bucket with its contents verified, the privacy-log upload.
5. **Logs** in staging's Cloud Logging: severity parsed, load balancer and server records joined by one trace, no `log.rejected`, no unexpected ERROR records, the server error metric counting.
6. **Reboot:** reset the app VM; the service comes back and the data persists.
7. **Teardown:** destroy everything, then check that nothing billable remains.

It also covers:

- **A Postgres cutover rehearsal.** Seed the staging SQLite ledger with synthetic data through the app. Then run the cutover in `infra/README.md`: stop, last SQLite backup, copy to Postgres, switch `ledger_database = "postgres"`, reboot. Verify the same data through the API, then a `rotate-postgres` backup and its restore. Where staging shows the runbook is wrong, the runbook is fixed.
- **A real phone against staging.** A native debug build pointing at the staging URL runs on a test phone (the Fold, SM-F971N): sign-in, then one transaction. The build refuses any origin but the staging URL, and no `adb reverse` is involved. It signs the phone out.
- **Real email delivery** through Resend from a staging sender, using the staging key, to a Resend test recipient. No mail goes to a real person's inbox.

Not covered by staging: real Jev accuracy, app-store builds, and anything that needs real user data.

## Production

The live service: the GCP project `speely`, served at `speely.app`. It holds real users' ledgers and the production secrets.

- **Changes:** only through merged PRs. After an `infra/` PR merges, the orchestrator runs `terraform plan`, reads it, and applies only what the PR intends. A change to the VM's `user-data` needs one app VM reboot to take effect.
- **Tests:** none run against production. Device runs and tests never point at it (`device-runs.md`). After a change, the orchestrator only checks health, backups and logs.
- **The user's call:** deleting production data or accounts, load tests against production, the Postgres cutover, and deployments outside a merged PR.
- **Watch:** a device run watches production's Cloud Logging for stray phone traffic, 5xx, ERROR and `log.rejected` records (`.claude/rules/device-cloud-logs.md`).
