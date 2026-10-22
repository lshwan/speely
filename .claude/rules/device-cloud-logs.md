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

- **Two levels, both enough to follow the code.** `info` records normal
  operation — every request and job with its outcome, every state change,
  refusal and retry. `debug` records each decision point on the way — which
  branch was taken and why (reason class, counts, sizes, ids), each external
  call and its result, each step of a multi-step job — with the source
  location (file, line, function) of each record and the stack frames of each
  error, so a reader can follow the code path line by line from the records
  alone. Debug adds steps, never data: both levels keep the logging rule in
  `coding-style.md`.
- **A run keeps readable records.** The production side of every run is read
  in Cloud Logging. A run against a temporary server runs that server at `debug`
  (`SPEELY_LOG_LEVEL=debug`) and keeps its output for the run's window; a
  harness that discards it is the first gap to fix.
- **The check covers both levels**: the `info`
  records must show what happened, and the `debug` records must let you follow
  the code path that produced it line by line — the branch taken, the reason
  class, the external call and its result, the source location.
- **Every failure, every refusal, every 5xx and every unexpected state in the
  run is checked against those records**: from them alone, can you tell which
  request, route, outcome, reason class and trace it was, and where it went
  wrong, down to the function and line? Follow its trace id from the load balancer through the server records
  and spans. A failure the phone shows from the server carries the first
  characters of that trace id as its `오류 번호`.
- **When the answer is no, the missing record is a defect**, fixed in the same
  piece of work by the worker that owns it (the head orchestrator delegates
  it), through `server/telemetry/` only — a field or event in `log-records.ts`,
  with a test — within the logging rule in `coding-style.md` (ids, counts,
  statuses, durations, reason classes, error codes; never bodies, card text,
  merchants, amounts, names, emails, tokens or query strings).
- **A failure that never reaches the server** (on-device extraction, model
  download, capture before upload) is made traceable as its own unit: a new client signal reaching a server record whose
  fields are only ids, codes and statuses — never a channel that carries the
  user's data.
- **Report it with the run's results**: which problems the logs explained, and
  which records were added or delegated for the ones they did not.
