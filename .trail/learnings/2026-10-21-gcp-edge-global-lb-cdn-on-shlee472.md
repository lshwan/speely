---
title: "GCP edge: global LB, CDN on hashed assets, private VM"
author: Shlee472
date: 2026-10-21
branch: lshwan/edge-lb
cost: { minutes: 15, tokens: 221078 }
touches:
  - infra/README.md
  - infra/apis.tf
  - infra/compute.tf
  - infra/dns.tf
  - infra/edge.tf
  - infra/locals.tf
  - infra/network.tf
  - infra/outputs.tf
  - infra/terraform.tfvars.example
  - infra/variables.tf
---

## Decided
- A global external Application LB (EXTERNAL_MANAGED) sits in front of the VM (infra/edge.tf). The backend group is named once, in `server_backend_group`, so a MIG can replace it later.
- The cert comes from Certificate Manager with DNS authorization (`_acme-challenge` CNAME in Cloud DNS), so it reaches ACTIVE before the apex A record moves.
- CDN covers only `/assets/*`: that route goes to a CDN backend with USE_ORIGIN_HEADERS. The server sends `public, max-age=31536000, immutable` only for files under dist/assets/ (fastify-static `setHeaders`). Everything else stays on the app-wide `no-store`.
- SPEELY_TRUST_PROXY = 35.191.0.0/16, 130.211.0.0/22 and the LB's global IP. The LB appends "<client>, <lb-ip>", so the first untrusted hop from the right is the client.
- Cutover runs through the `edge_cutover_stage` variable: vm_serves_apex → apex_on_load_balancer → load_balancer_only. Caddy and the VM's public IP exist only in the first two stages.

## Tried and ruled out
- A numeric hop-count trustProxy: it trusts any peer, so a direct connection could spoof its IP. Trusting only 127.0.0.1 behind the LB puts every user into one bucket.
- Going straight to the final state: the A record would point at a released IP while the TTL drains, which is an outage.

## Watch out
- registerModelDownloads' own @fastify/static registration used to send `public, max-age=0` on authenticated model downloads. It now needs `cacheControl: false`.
- For HTTP, the LB backend timeout bounds the whole response, so the dynamic backend uses 1800 s for the 640 MB model.
- Fastify's keepalive must outlast the LB's 600 s backend keepalive. Otherwise idle-connection reuse produces 502s.
- The LB forwarding rule costs about 26,500 KRW/month whatever the traffic, and the NAT IP costs the same as the old static IP.
- Stage 1 needs a VM reboot to pick up the user-data change.
