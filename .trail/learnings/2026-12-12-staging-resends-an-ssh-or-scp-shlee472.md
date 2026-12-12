---
title: "Staging resends an SSH or scp only when the IAP tunnel never opened, never a command that may have run"
author: Shlee472
date: 2026-12-12
branch: lshwan/staging-ssh-nits
cost: { minutes: 1, tokens: 12038 }
id: l-d3856b1a
scope: repo
status: active
replaces: l-ccb87360
src: agent
touches:
  - infra/scripts/staging/common.sh
  - infra/scripts/staging/up.sh
  - tests/tooling/staging-iap-ssh.test.ts
  - infra/scripts/deploy.sh
  - infra/compute.tf
  - infra/database.tf
---

## Decided
Takes over from the 2026-12-10 learning of the same title: corrects its scp exit-code line and notes that gcloud's key setup is idempotent; the rest is unchanged.

A staging run on dev a62556c lost its cutover (and five hours) to one IAP failure: `gcloud compute ssh --tunnel-through-iap` printed `Error while connecting [4047: 'Failed to lookup instance']` on a VM that existed and was reachable a step before. The staging ssh, ssh-script, database-ssh and scp helpers now resend up to 4 attempts, 20s apart, printing each retry — but only when gcloud exited 255 AND its stderr holds `Error during local connection to [stdin]: Error while connecting` (or `Unexpected error while connecting`).

Why that line proves the remote command never started (inferred from the gcloud SDK source on the operator's machine, not measured against IAP): `RunReceiveLocalData` in command_lib/compute/iap_tunnel.py logs it only when `_InitiateConnection` raises, before its loop forwards any byte from ssh, so ssh never finished its handshake. A tunnel lost mid-session raises `Unexpected error while reconnecting` instead, which the pattern does not match. Same rule as the acceptance helpers: resend only when the far side provably never saw the request.

## Tried and ruled out
Resending on exit status 255 alone: ssh also exits 255 when a session drops mid-command, and a backup, restore or migration must never run twice.

## Watch out
- gcloud's SSH key setup runs before the tunnel opens and is idempotent: with OS Login on (both staging VMs set `enable-oslogin = "TRUE"`), `GetOsloginState` (command_lib/util/ssh/ssh.py) imports the key to the OS Login profile only when it is missing; without OS Login, `EnsureSSHKeyExists` (command_lib/compute/ssh_utils.py) adds it to the VM's metadata only when it is missing. A never-connected resend therefore repeats no remote work with OS Login on or off; the first attempt may be the one that adds the key.
- gcloud compute scp (no `-O`, as up.sh calls it) runs ssh's SFTP mode over the same ProxyCommand, so a tunnel that never opened exits 255 and is resent like ssh. Only legacy `scp -O` would exit 1 and never be resent; nothing here uses it.
- A stdin script (staging_ssh_script) is buffered to a temp file and re-read per attempt; the other helpers run gcloud with stdin from /dev/null.
- gcloud's stderr is split off with `2>&1 1>&3 | tee` inside a `set -o pipefail` subshell so `$(staging_ssh …)` captures stdout only and the status is gcloud's, not tee's. The subshell does not fire the planned-outage EXIT trap.
- infra/scripts/deploy.sh (production) does not use these helpers and has no retry.

In the code: `staging_gcloud_over_iap`, `iap_never_connected_pattern`, `iap_connect_attempts`, `iap_connect_retry_delay_seconds` in infra/scripts/staging/common.sh; the scp call in infra/scripts/staging/up.sh; `enable-oslogin` in infra/compute.tf and infra/database.tf; tests/tooling/staging-iap-ssh.test.ts.
