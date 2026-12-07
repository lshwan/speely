---
title: The format check runs on Linux; Swift formatting there uses the pinned Swift 6.0.3 Docker image
author: Shlee472
date: 2026-12-07
branch: lshwan/ci-format-runner
cost: { minutes: 17, tokens: 126791 }
id: l-6c575316
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/check.yml"
  - docs/process/environments.md
  - scripts/review/format.ts
---

## Decided
- CI's `format` job runs on ubuntu-24.04, not macos-15. Hosted macOS jobs went unacquired: GitHub's annotation was "The job was not acquired by Runner of type hosted even after multiple attempts" (runner_id 0, no steps), and GitHub cancelled them at 15 minutes. Measured on 2026-12-07 over 100 Validate runs: 2 of 103 macos-15 jobs, against 0 of 945 Ubuntu jobs. This stall is GitHub's acquisition limit. It is not the job's timeout-minutes, which doesn't count queue time, and not the concurrency group, which never cancels dev push runs.
- On macOS, the format script still uses Xcode 16.2's swift-format. On any other OS it runs swift-format from swift:6.0.3-noble, pinned by digest (Xcode 16.2 ships Swift 6.0.3), through `docker run --network none`. The 5 Swift files and 9 drifted variants of each (50 inputs) gave byte-identical output, exit codes and errors from both binaries. Both binaries print "main" for `--version`, so the pin is the Xcode version or the image digest.

## Tried and ruled out
- Splitting into a Linux job (Prettier, ruff) and a macOS Swift job: the Swift job could still stall.
- Running the Swift job only when Swift changed: the staging same-commit gate needs every job to succeed, and a skipped job fails it.

## Watch out
- Upgrading Xcode means moving both pins together: the Xcode version and the image digest. Re-run the equivalence check on drifted inputs first.

In the code: scripts/review/format.ts (pinnedXcodeVersion, pinnedSwiftFormatImage, resolveSwiftFormat), .github/workflows/check.yml (format job).
