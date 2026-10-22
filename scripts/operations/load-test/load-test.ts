import { mkdir, writeFile } from 'node:fs/promises';
import { cpus, totalmem, type as osType } from 'node:os';
import { resolve } from 'node:path';
import { createSessionClient, syntheticClientAddress, type LoadTarget } from './load-client';
import {
  createSampleRecorder,
  degradedErrorRate,
  type SampleRecorder,
  degradedP95Ms,
  firstDegradedStage,
  summarizeStage,
  type StageSummary,
} from './load-metrics';
import { probeRateLimits } from './rate-limit-probe';
import { startTemporaryServer, type ProcessSample, type TemporaryServer } from './temporary-server';
import { deleteSyntheticAccount, runVirtualUser, type VirtualUserOutcome } from './load-traffic';
import { parseRunParameters, reportPath, type RunParameters } from './run-parameters';
import { waitUnlessStopped } from './stoppable-delay';

const processSampleIntervalMs = 5_000;

const repeatedInterruptMs = 1_000;

type ProcessPeak = { stage: number; peakResidentMegabytes: number; peakCpuPercent: number };

/** Samples the temporary server's memory, and its CPU use between samples, until the signal stops it. */
async function watchServerProcess(
  server: TemporaryServer,
  recorder: SampleRecorder,
  signal: AbortSignal,
): Promise<ProcessPeak[]> {
  const samples: Array<{ stage: number; residentMegabytes: number; cpuPercent: number }> = [];
  let previous: (ProcessSample & { atMs: number }) | undefined;

  while (!signal.aborted) {
    const sample = await server.sampleProcess();
    const atMs = performance.now();

    if (sample && previous)
      samples.push({
        stage: recorder.currentStage(),
        residentMegabytes: sample.residentMegabytes,
        cpuPercent: Math.round(
          ((sample.cpuSeconds - previous.cpuSeconds) / ((atMs - previous.atMs) / 1000)) * 100,
        ),
      });
    previous = sample ? { ...sample, atMs } : undefined;
    await waitUnlessStopped(processSampleIntervalMs, signal);
  }

  const stages = [...new Set(samples.map(sample => sample.stage))];
  return stages.map(stage => {
    const stageSamples = samples.filter(sample => sample.stage === stage);
    return {
      stage,
      peakResidentMegabytes: Math.max(...stageSamples.map(sample => sample.residentMegabytes)),
      peakCpuPercent: Math.max(...stageSamples.map(sample => sample.cpuPercent)),
    };
  });
}

/** Adds users at each stage's start and keeps them all running until the last stage ends. */
async function runStages(options: {
  target: LoadTarget;
  parameters: RunParameters;
  recorder: SampleRecorder;
  signal: AbortSignal;
}): Promise<Array<Promise<VirtualUserOutcome>>> {
  const { target, parameters, recorder, signal } = options;
  const users: Array<Promise<VirtualUserOutcome>> = [];

  for (const [stage, userCount] of parameters.stages.entries()) {
    if (signal.aborted) break;
    recorder.beginStage(stage);

    while (users.length < userCount) {
      const userNumber = users.length + 1;
      const clientAddress = syntheticClientAddress(userNumber);
      users.push(
        runVirtualUser({
          register: createSessionClient({ target, clientAddress, recorder }),
          signIn: createSessionClient({ target, clientAddress, recorder }),
          userNumber,
          importRows: parameters.importRows,
          signal,
        }),
      );
    }

    if (!(await waitUnlessStopped(parameters.stageSeconds * 1000, signal))) break;
  }

  return users;
}

/** Accounts the run created that cleanup did not confirm deleted, and registrations that never answered. */
function leftoverAccounts(users: {
  accounts: number;
  accountsDeleted: number;
  possiblyCreated: number;
}): number {
  return users.accounts - users.accountsDeleted + users.possiblyCreated;
}

async function runLoadTest(options: {
  parameters: RunParameters;
  target: LoadTarget;
  server: TemporaryServer | undefined;
  stop: AbortController;
}) {
  const { parameters, target, server, stop } = options;
  const recorder = createSampleRecorder();
  const processPeaks = server
    ? watchServerProcess(server, recorder, stop.signal)
    : Promise.resolve([]);

  const users = await runStages({ target, parameters, recorder, signal: stop.signal });
  const interrupted = stop.signal.aborted;
  stop.abort();
  const outcomes = await Promise.all(users);

  const cleanupStage = parameters.stages.length;
  const cleanupStartedAt = performance.now();
  recorder.beginStage(cleanupStage);
  const deletions = await Promise.all(
    outcomes.map(outcome =>
      outcome.account ? deleteSyntheticAccount(outcome.account) : Promise.resolve(false),
    ),
  );
  const cleanupSeconds = Math.max((performance.now() - cleanupStartedAt) / 1000, 0.001);
  const rateLimits = await probeRateLimits({
    target,
    probeClientAddress: syntheticClientAddress(0),
    otherClientAddress: syntheticClientAddress(outcomes.length + 1),
  });

  const stages = parameters.stages.map((users, stage) =>
    summarizeStage(recorder.samples(), { stage, users, durationSeconds: parameters.stageSeconds }),
  );

  return {
    parameters: { ...parameters, target: parameters.target ?? 'temporary local server' },
    interrupted,
    generator: {
      os: osType(),
      cpu: cpus()[0]?.model,
      cpuCount: cpus().length,
      memoryBytes: totalmem(),
      node: process.version,
    },
    thresholds: { degradedErrorRate, degradedP95Ms },
    firstDegradedStage: firstDegradedStage(stages) ?? null,
    stages,
    cleanup: summarizeStage(recorder.samples(), {
      stage: cleanupStage,
      users: outcomes.length,
      durationSeconds: cleanupSeconds,
    }),
    serverProcess: await processPeaks,
    users: {
      started: outcomes.length,
      failed: outcomes.flatMap(outcome =>
        outcome.type === 'failed' ? [{ step: outcome.step, status: outcome.status }] : [],
      ),
      accounts: outcomes.filter(outcome => outcome.account).length,
      accountsDeleted: deletions.filter(Boolean).length,
      // A registration that timed out may still have been committed.
      possiblyCreated: outcomes.filter(
        outcome => outcome.type === 'failed' && outcome.step === 'register' && outcome.status === 0,
      ).length,
    },
    rateLimits,
  };
}

function printStage(summary: StageSummary): void {
  console.log(`\nstage ${summary.stage}: ${summary.users} users, ${summary.durationSeconds} s`);
  console.table(
    summary.routes.map(route => ({
      route: route.route,
      requests: route.requests,
      'req/s': route.throughputPerSecond,
      'error %': Math.round(route.errorRate * 1000) / 10,
      p50: route.p50Ms,
      p95: route.p95Ms,
      p99: route.p99Ms,
    })),
  );
}

const parameters = parseRunParameters(process.argv.slice(2));

const startedAt = new Date();

// Installed before the server starts: it runs in its own process group, so only this process
// stops it. The first interrupt ends the stages early and still deletes the accounts; a later one
// ends the run now. npx and tsx forward the terminal's SIGINT, so one press arrives more than once.
const stop = new AbortController();
const interruption = { firstAtMs: 0 };
const interrupt = () => {
  if (stop.signal.aborted && Date.now() - interruption.firstAtMs > repeatedInterruptMs)
    process.exit(130);
  if (stop.signal.aborted) return;
  interruption.firstAtMs = Date.now();
  stop.abort();
};
const interruptSignals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
for (const signal of interruptSignals) process.on(signal, interrupt);

const server = parameters.target
  ? undefined
  : await startTemporaryServer(
      resolve('.cache/load-test', String(startedAt.getTime())),
      stop.signal,
    ).catch((error: unknown) => {
      for (const signal of interruptSignals) process.off(signal, interrupt);
      throw error;
    });

const targetOrigin = parameters.target ?? server?.origin;
if (!targetOrigin) throw new Error('No --target was given and no temporary server started.');

try {
  const report = await runLoadTest({
    parameters,
    target: {
      origin: targetOrigin,
      requestOrigin: targetOrigin,
      clientAddresses: parameters.clientAddresses,
    },
    server,
    stop,
  });
  const outputPath = reportPath(parameters, startedAt);
  await mkdir(resolve('reports/load-test'), { recursive: true });
  await writeFile(
    outputPath,
    `${JSON.stringify({ startedAt: startedAt.toISOString(), ...report }, null, 2)}\n`,
  );

  report.stages.forEach(printStage);
  const leftovers = leftoverAccounts(report.users);
  if (report.interrupted) console.log('\ninterrupted: later stages did not run');
  console.log(`\nfirst degraded stage: ${report.firstDegradedStage ?? 'none'}`);
  console.log(
    `rate limits: spoofing ${report.rateLimits.spoofVerdict}, other client ${report.rateLimits.distinctClientVerdict}, first probe status ${report.rateLimits.spoofedStatuses[0]}`,
  );
  console.log(
    `users failed: ${report.users.failed.length}, accounts deleted: ${report.users.accountsDeleted}/${report.users.accounts}, possibly left behind: ${leftovers}`,
  );
  console.log(`report: ${outputPath}`);
  if (
    leftovers > 0 ||
    report.rateLimits.spoofVerdict === 'evaded' ||
    report.rateLimits.distinctClientVerdict === 'shared'
  )
    process.exitCode = 1;
} finally {
  for (const signal of interruptSignals) process.off(signal, interrupt);
  await server?.stop();
}
