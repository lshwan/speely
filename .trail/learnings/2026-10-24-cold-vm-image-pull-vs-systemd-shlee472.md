---
title: Cold VM image pull vs systemd start timeout
author: Shlee472
date: 2026-10-24
branch: lshwan/server-start-timeout
cost: { minutes: 3, tokens: 90162 }
touches:
  - infra/README.md
  - infra/compute.tf
  - infra/database.tf
  - infra/locals.tf
  - infra/vm/cloud-init.yaml.tftpl
  - infra/vm/database/cloud-init.yaml.tftpl
---

## Decided
- The units that pull an image in ExecStartPre (speely-server, speely-otel-collector, speely-database) set TimeoutStartSec from one Terraform local, `container_start_timeout` in infra/locals.tf, which is passed into both cloud-init templates. A fresh VM has no cached layers, and its full pull outlasts systemd's default start timeout. The staging run saw the cancel at about 60 s ("start-pre operation timed out", docker "context canceled"), then a restart loop while the LB answered 503.
- An unreachable registry still fails: the pull errors out or hits the timeout, then Restart=always retries after 30 s.

## Tried and ruled out
- Moving the pull into a separate Type=oneshot unit: oneshot units have no start timeout by default, so that unit would need an explicit timeout anyway, plus an extra unit.

## Watch out
- Each template variable must be passed to both templatefile calls (compute.tf, database.tf), or Terraform fails at plan time. Staging copies infra/*.tf and infra/vm/, so it picks the change up.
- Production VMs keep most layers cached, which hides this until a VM is recreated. A user-data change takes effect only after a reboot.
