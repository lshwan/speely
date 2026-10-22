# Cloud logs during real-device runs

Every real-device run — `npm run test:device`, the opt-in device specs, or
driving the phone by hand — is watched in production Cloud Logging for its whole
window, from the first phone action to teardown.

- **What to watch** (`gcloud logging read`): load-balancer requests whose user
  agent names the test phone's model; any 5xx; every ERROR-severity record
  (`server.error` among them); and every `log.rejected` at any severity — it
  keeps the level of the call it replaced, and always means something tried to
  log outside the allow-list.
- **A device run reaches no production server.** A phone request in production
  means the installed app points at production: stop the run, then find what
  the run created there before doing anything else.
- **Arm the watch before the run starts**, as a background monitor, not a check
  afterwards.
- **Report it with the run's results**: "0 phone requests reached production",
  or exactly what did, along with any 5xx, ERROR-severity or `log.rejected` records in the window.

## Logs must be enough to debug the run

Watching for stray traffic is half of it. The other half: the logs a run
produces must let someone who was not watching trace and debug any problem it
hits.

- **Every failure, every refusal, every 5xx and every unexpected state in the
  run is checked against the logs**: from the records alone (production Cloud
  Logging, or the test server's telemetry for a run against a temporary
  server), can you tell which request, route, outcome, reason class and trace
  it was, and where it went wrong? Follow its trace id from the load balancer
  through the server records and spans.
- **When the answer is no, the missing record is a defect**: add it in the same
  piece of work, through `server/telemetry/` only — a field or event in
  `log-records.ts`, with a test — within the logging rule in `coding-style.md`
  (ids, counts, statuses, durations, reason classes, error codes; never bodies,
  card text, merchants, amounts, names, emails, tokens or query strings). A gap
  that needs a client-side signal goes through the existing error-reference
  path, not a new log of user data.
- **Report it with the run's results**: which problems the logs explained, and
  which records were added for the ones they did not.
