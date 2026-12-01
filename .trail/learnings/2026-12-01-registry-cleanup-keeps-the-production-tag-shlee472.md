---
title: "Registry cleanup keeps the production tag by an explicit keep rule, and counts manifests not builds"
author: Shlee472
date: 2026-12-01
branch: lshwan/registry-keep-production
cost: { minutes: 6, tokens: 106351 }
id: l-ea54d5d0
scope: repo
status: active
src: agent
touches:
  - tests/tooling/registry-cleanup-policy.test.ts
  - infra/registry.tf
  - infra/README.md
---

## Decided
The Artifact Registry cleanup policy carries a KEEP rule on `tag_state = TAGGED`, `tag_prefixes = [local.release_tag]`, so the image the VM pulls on every start is never deleted however old. KEEP beats DELETE when a version matches both (documented), and a kept image index keeps the manifests it references. The recent-versions KEEP was raised from 5 to 15 versions so it keeps about five builds, as originally meant. Staging inherits both through the assembled config; nothing in infra/staging overrides the repository.

Cause of the missing `:production` tag (Dec 2026): the old policy was KEEP 5 most recent versions + DELETE anything (tag_state ANY) older than 30 days. A buildx push is three versions (index, linux/amd64 manifest, attestation manifest), so "5 versions" kept only ~2 builds. The deployed image was >30 days old and outside those, so DELETE took it. The VM kept serving from its local copy; any restart would have failed to pull.

## Tried and ruled out
- Confirming from audit logs: cleanup deletions are logged only as Data Access (DATA_WRITE) logs, which are off in the project, so no deletion record exists. The cause rests on documented policy semantics plus what the registry held.
- Exact tag match: the API only offers prefix matching, so `production` also keeps any tag starting with it. Over-keeping is the safe direction; deploy.sh only adds git-sha tags (hex, never starting with "p").

## Watch out
- `most_recent_versions.keep_count` counts versions per package, and every child manifest is a version. Size it in builds x 3.
- The restored production image was pushed with `docker save`/`docker push`, so it is a single manifest, not an index; the next deploy.sh push makes it an index again.
- In the code: infra/registry.tf, guarded by tests/tooling/registry-cleanup-policy.test.ts; recovery steps in infra/README.md (rollback section).
