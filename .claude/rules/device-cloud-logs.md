# Cloud logs during real-device runs

Every real-device run — `npm run test:device`, the opt-in device specs, or
driving the phone by hand — is watched in production Cloud Logging for its whole
window, from the first phone action to teardown.

- **What to watch** (`gcloud logging read`): load-balancer requests whose user
  agent names the test phone's model; any 5xx; and every ERROR-severity
  server record (`server.error`, `log.rejected`).
- **A device run reaches no production server.** A phone request in production
  means the installed app points at production: stop the run, then find what
  the run created there before doing anything else.
- **Arm the watch before the run starts**, as a background monitor, not a check
  afterwards.
- **Report it with the run's results**: "0 phone requests reached production",
  or exactly what did, along with any 5xx or ERROR-severity records in the window.
