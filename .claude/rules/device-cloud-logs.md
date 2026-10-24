# Logs during real-device and staging runs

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

## Logs must be enough to debug the run

Watching for stray traffic is half of it. The other half: the logs a run
produces must let someone who was not watching follow what every test did and
debug any problem it hits. This half applies to real-device runs (their
temporary server's records) and to the staging acceptance run (its records in
staging's Cloud Logging); the local Playwright and Vitest suites are outside it.

- **The levels each carry their part** (defined in `coding-style.md`): `info`
  shows normal operation and the checkpoints of the logic — where a flow decides
  and why, each external call and its result, each step of a multi-step job —
  named so a reader can place each one in the code; `warn` every handled
  problem; `error` every unhandled one, with its stack frames. From production's
  records alone a reader can tell which checkpoints a flow passed and where it
  stopped. `debug` is development-only detail on top, explaining why — sub-step
  timings, shapes between stages, retries. Every level keeps the whole logging
  rule in `coding-style.md`, categorization exception included.
- **A run keeps readable records.** The production side of every run is read in
  Cloud Logging. A run against a temporary server runs that server at `debug`
  (`SPEELY_LOG_LEVEL=debug`) and keeps its output for the run's window; a
  harness that discards it is the first gap to fix.
- **Every test's records are reachable**, wherever they live — the temporary
  server's log file, staging's Cloud Logging, or production's (load balancer and
  any stray request). The harness records each test's time window, the opaque ids
  of what it created and the trace ids of its requests; the window only bounds
  the query, and records are selected by those trace or created ids
  (load-balancer records by trace id, together with the test phone's user agent
  for phone requests), never by the window alone. Attached load-balancer records drop the client IP and query
  string. The extract is attached to the test's result, always on failure, and
  kept only in the ignored `test-results/` and `reports/`. No test name or new
  data reaches the server.
- **Every test, passing or failing, is traced through those records.** Normal
  operation must be followable, not only errors: from the records alone,
  rebuild each test's flow — the load-balancer request where there is one,
  the server request (route, status, latency), the `info` checkpoints in
  order (each decision and its
  reason class, each Jev, mail or backup call and its result, each step of a
  multi-step job) and the outcome — and compare it with what the test did.
  The phone's requests are identifiable as the phone (app kind and version,
  user-agent family), and its behaviour reads off them: an offline save resent
  exactly once, a model download's ticket then ranged requests, a sign-in, a
  password change ending the other sessions. A passing test whose flow the
  records cannot show is a defect, the same as an unexplained failure.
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
- **Report it with the run's results**: "0 phone requests reached production",
  or exactly what did; any 5xx, ERROR-severity or `log.rejected` records in the
  window; per test, whether its flow could be rebuilt from the records alone;
  which problems the logs explained, and which records were added or delegated
  for the flows and problems they did not.
