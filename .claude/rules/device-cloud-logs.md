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
  means the installed app points at production: stop the run, then find what the
  run created there before doing anything else.
- **Arm the watch before the run starts**, as a background monitor, not a check
  afterwards.
- **Report it with the run's results**: "0 phone requests reached production",
  or exactly what did, along with any 5xx, ERROR-severity or `log.rejected`
  records in the window.

## Logs must be enough to debug the run

Watching for stray traffic is half of it. The other half: the logs a run
produces must let someone who was not watching trace and debug any problem it
hits.

- **Every level is enough to follow the logic** (levels in `coding-style.md`).
  `info` shows normal operation, `warn` every handled problem, `error` every
  unhandled one. `debug` records the checkpoints of the logic — where a flow
  decides (which outcome and its reason class), each external call and its
  result, each step of a multi-step job — named so a reader can place each one
  in the code, with the stack frames of each error. Every level keeps the whole
  logging rule in `coding-style.md`, categorization exception included. From the
  records alone a reader can tell which checkpoints a flow passed and where it
  stopped; it is not a trace of every line. Debug is development-only and never
  runs in production.
- **A run keeps readable records.** The production side of every run is read in
  Cloud Logging. A run against a temporary server runs that server at `debug`
  (`SPEELY_LOG_LEVEL=debug`) and keeps its output for the run's window; a
  harness that discards it is the first gap to fix.
- **The check covers every level**: `info`, `warn` and `error` must show what
  happened, and `debug` which checkpoints led there — the decision and its
  reason class, the external call and its result. Against production only the
  first three exist, so they alone must place a problem at its flow and outcome.
- **Every failure, every refusal, every 5xx and every unexpected state in the
  run is checked against those records**: from them alone, can you tell which
  request, route, outcome, reason class and trace it was, and where it went
  wrong, down to the checkpoint where it stopped? Follow its trace id from the
  load balancer through the server records and spans. A failure the phone shows
  from the server carries the first characters of that trace id as its
  `오류 번호`.
- **When the answer is no, the missing record is a defect**, fixed in the same
  piece of work by the worker that owns it (the head orchestrator delegates it),
  through `server/telemetry/` only — a field or event in `log-records.ts`, with
  a test — within the logging rule in `coding-style.md` (ids, counts, statuses,
  durations, reason classes, error codes; never bodies, card text, merchants,
  amounts, names, emails, tokens or query strings).
- **A failure that never reaches the server** (on-device extraction, model
  download, capture before upload) is made traceable as its own unit: a new
  client signal reaching a server record whose fields are only ids, codes and
  statuses — never a channel that carries the user's data.
- **Report it with the run's results**: which problems the logs explained, and
  which records were added or delegated for the ones they did not.
