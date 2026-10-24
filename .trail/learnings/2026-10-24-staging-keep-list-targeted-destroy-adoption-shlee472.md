---
title: "Staging keep-list: targeted destroy, adoption, gcloud stderr"
author: Shlee472
date: 2026-10-24
branch: lshwan/server-start-timeout
cost: { minutes: 37, tokens: 284119 }
touches:
  - infra/README.md
  - infra/scripts/staging/common.sh
  - infra/scripts/staging/down.sh
  - tests/tooling/staging-down.test.ts
  - infra/scripts/staging/up.sh
  - tests/tooling/staging-design-model.test.ts
  - docs/process/environments.md
  - infra/scripts/staging.sh
  - scripts/operations/staging/destroy-targets.ts
  - scripts/operations/staging/print-destroy-targets.ts
---

## Decided
- Staging down keeps the certificate chain, the DNS zone and its ACME record, the NS delegation, the Artifact Registry repo and the secret slots (`kept_resources` in infra/scripts/staging/common.sh, one "address import-id" line each). It destroys the rest with `terraform destroy -target`. The targets are every managed resource in `terraform state pull`, minus the kept ones and their transitive dependencies (scripts/operations/staging/destroy-targets.ts), because a targeted destroy also destroys dependents.
- Each worktree has its own .cache/staging-infra state, so up and `down --all` import kept resources missing from the state. "Cannot import non-existent remote object" or SERVICE_DISABLED means absent.
- Kept secret slots hold no versions between runs. A disabled version is still billed, and the free tier of 6 is per billing account.

## Tried and ruled out
- Treating run 1's "Artifact Registry repositories" leftover as a deletion race: it was gcloud's stderr status line ("Listing items under project …"), merged into the listing by `2>&1`. Capture stdout and stderr apart (`run_capturing`).
- `terraform destroy -exclude`: Terraform 1.16 has no such flag.

## Watch out
- bash 3.2 has no inherit_errexit: a failure inside a function called in `$(…)` does not stop it. Return the failure by hand (`x="$(cmd)" || return 1`).
- On COS the VM's /tmp is a small tmpfs: copy large files to the data disk.
