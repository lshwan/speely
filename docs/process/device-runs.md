---
description: "Before driving a physical phone or running npm run test:device: verify the installed app's API origin and adb reverse mappings, no local server on reverse-mapped ports, arm the production Cloud Logging watch; two past incidents wrote test data to production or a live ledger."
---

# Driving a phone: check the app's target first

Before `npm run test:device`, or any step that changes data on a phone, confirm
which server the installed app actually talks to. A wrong target writes test
data into production or into someone's real ledger, and it has happened three times.

- A freshly installed production APK still served an old bundle from its
  WebView service worker, with origin `127.0.0.1:4183`. `adb reverse` forwarded
  that origin to a live local server.
- The device suite ran while the production APK was installed, with its origin
  locked to `https://speely.app`, and created synthetic accounts on production.
  Checking `adb reverse` alone did not catch this.
- After the suite build replaced a production build, the first launch still ran
  the production build's cached web code and reached production before the
  cache was cleared.

Before driving the phone:

1. Read the running WebView's API origin, from `document.scripts` and the
   built bundle's configured origin. It must be the suite's native-debug build
   pointing at `http://127.0.0.1:4183`.
2. `adb reverse --list` maps only what the run needs, to the run's temporary
   server.
3. No other local server listens on a port that is reverse-mapped.
4. When the phone had a production build, run the first launch after installing
   the suite build offline (`svc wifi disable`, `svc data disable`, launch,
   force-stop, launch again, restore). The old build's cached web code runs
   once on that launch, before the new build's kill-switch worker clears it, and
   with the network on it calls production (`/api/me`,
   `/api/account/deletion-result`).
5. Arm the production Cloud Logging watch (`.claude/rules/device-cloud-logs.md`).
   A phone request reaching production stops the run.

The suite also refuses a build that isn't the suite's own native-debug build.
That refusal is a backstop, not a substitute for these checks.
