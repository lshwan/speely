---
title: "Copying an image between registries by digest needs buildx's carbon-copy mode"
author: Shlee472
date: 2026-12-05
branch: lshwan/staging-image-copy
cost: { minutes: 5, tokens: 79188 }
id: l-61500a0c
scope: repo
status: active
src: agent
touches:
  - infra/scripts/staging/up.sh
  - tests/tooling/staging-upgrade.test.ts
---

## Decided
The staging copy of a server image (production's previous release at up, the candidate at the switch) runs `docker buildx imagetools create --prefer-index=false`. That flag is buildx's carbon-copy mode for a single source: the manifest bytes, and so the digest, stay the source's own, for a single image manifest and for an index alike. The digest check after the copy stays; it caught this.

## Tried and ruled out
- Plain `imagetools create --tag <dest> <source>` (the earlier code): buildx defaults to `--prefer-index=true` and wraps a single image manifest in a new index. Production's image is a single OCI manifest, so the staging run on 0e10ad2 refused at copy_server_image (sha256:772a769a… became sha256:24e9ffec…). An index source is copied unchanged either way, which is why this hid until production pushed a single manifest.
- crane / skopeo / regctl / oras: none is on the machine; the buildx flag needs no new dependency.

## Watch out
Any new registry-to-registry copy that must keep a digest needs the same flag. Checked on a local registry:2 with a crafted single manifest (one layer) and an index over it.

In the code: infra/scripts/staging/up.sh copy_server_image; tests/tooling/staging-upgrade.test.ts "the image copy".
