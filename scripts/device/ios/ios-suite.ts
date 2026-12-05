import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { jevModel } from '../../../domain/jev-model';
import { startApiSwitchboard, type ApiSwitchboard } from './api-switchboard';
import { summarizeIdleStalls, writeIdleStallStarts } from './idle-stall-files';
import { buildSimulatorTestApp, sha256Of } from './ios-app-build';
import { assertAppTargets } from './ios-app-origin';
import { writeSyntheticCardFile } from './ios-file-fixture';
import {
  appDataContainer,
  installApp,
  installedAppBundle,
  prepareSuiteSimulator,
  releaseSuiteSimulator,
  resetAppState,
  suiteDeviceSchema,
  suiteSimulators,
  syntheticFileDirectory,
  type SimulatorTarget,
  type SuiteSimulator,
} from './ios-simulator';
import {
  startFixture,
  suiteCases,
  type RequiredResponse,
  type SimulatorCheck,
  type SuiteCase,
} from './ios-suite-cases';
import { startSuiteServer, type HttpTraceEvent } from './ios-suite-server';
import {
  describeSuiteStallRetries,
  keepStalledAttempt,
  runWithStallRetry,
  stallRetriedCases,
  type RetriedResult,
  type SuiteCaseAttempt,
} from './ios-suite-stall-retry';
import { requireJevKey } from '../../operations/jev-key';
import {
  describeSuiteRunRecording,
  iosSuiteOutcome,
  readSuiteCheckout,
  recordDecidedSuiteRun,
} from '../suite-runs';
import {
  builtAppPath,
  readTestOutcome,
  runLogged,
  runTestMethod,
  TestRunPastWallClockError,
} from './xcode-tests';
import {
  stallExperimentSchema,
  stallExperimentSetup,
  suiteRunnerVariables,
  type StallExperiment,
  type StallExperimentSetup,
} from './stall-experiment';
import {
  seededSessionRunnerVariables,
  startSeededSession,
  type SessionSeed,
} from './seeded-session';
import {
  judgeAppTestAttempt,
  type AppTestAttempt,
  type AppTestVerdict,
} from './xcode-test-verdict';

/** The switchboard's fixed loopback port, which the suite's app build is pointed at. */
const iosSuiteApiPort = 8796;

const deletedOwnerFixtureName = 'speely-test-deleted-owner.txt';

const swiftTestSources = [
  'ios/App/SpeelyUITests/SpeelyUITests.swift',
  'ios/App/SpeelyCryptoTests/SpeelyCryptoTests.swift',
] as const;

type CaseAttemptResult = { name: string; method: string; passed: boolean; failures: string[] };

type CaseResult = RetriedResult<CaseAttemptResult>;

type SuiteContext = {
  runDirectory: string;
  target: SimulatorTarget;
  simulator: SuiteSimulator;
  switchboard: ApiSwitchboard;
  buildFields: Record<string, unknown>;
  setup: StallExperimentSetup;
  interrupted: AbortSignal;
  jevKey: string;
};

function failureText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function selectedCases(only: string | undefined): readonly SuiteCase[] {
  if (!only) return suiteCases;
  const names = new Set(only.split(','));
  const unknown = [...names].filter(name => !suiteCases.some(suiteCase => suiteCase.name === name));
  if (unknown.length) throw new Error(`Unknown iOS suite cases: ${unknown.join(', ')}`);
  return suiteCases.filter(suiteCase => names.has(suiteCase.name));
}

function missingResponses(
  required: readonly RequiredResponse[],
  httpTrace: readonly HttpTraceEvent[],
): string[] {
  return required
    .filter(
      expected =>
        !httpTrace.some(
          event =>
            event.stage === 'response' &&
            event.method === expected.method &&
            event.route === expected.route &&
            event.status === expected.status,
        ),
    )
    .map(expected => `No ${expected.status} for ${expected.method} ${expected.route}`);
}

async function writeDeletedOwnerFixture(simulator: SuiteSimulator, ownerId: string) {
  const documents = join(await appDataContainer(simulator), 'Documents');
  await mkdir(documents, { recursive: true });
  await writeFile(join(documents, deletedOwnerFixtureName), ownerId, { mode: 0o600 });
}

async function checkDeletedAccountKeyAbsent(
  context: SuiteContext,
  caseDirectory: string,
  ownerId: unknown,
): Promise<void> {
  if (typeof ownerId !== 'string') throw new Error('The remote deletion recorded no owner');
  await writeDeletedOwnerFixture(context.simulator, ownerId);
  const resultPath = join(caseDirectory, 'deleted-account-key.xcresult');
  const method = 'testPreviouslyDeletedAccountKeyIsAbsent';
  await runTestMethod({
    scheme: 'SpeelyCryptoTests',
    method,
    udid: context.simulator.udid,
    resultPath,
    logPath: join(caseDirectory, 'deleted-account-key.log'),
    signal: context.interrupted,
  });
  const outcome = await readTestOutcome({ resultPath, scheme: 'SpeelyCryptoTests', method });
  if (outcome.methodResult !== 'Passed')
    throw new Error(`${method} ${outcome.methodResult}, not Passed`);
}

async function runSimulatorCheck(options: {
  check: SimulatorCheck;
  context: SuiteContext;
  caseDirectory: string;
  reportPath: string;
  reportFields: Record<string, unknown>;
}): Promise<void> {
  const { check, context, caseDirectory, reportPath, reportFields } = options;
  switch (check) {
    case 'private-native-framework':
      return runLogged(
        'python3',
        [
          'scripts/device/ios/verify-ios-installed-native.py',
          context.simulator.udid,
          join(caseDirectory, 'private-native-framework.json'),
        ],
        {
          logPath: join(caseDirectory, 'private-native-framework.log'),
          signal: context.interrupted,
        },
      );
    case 'erased-storage':
      return runLogged(
        'python3',
        [
          'scripts/device/ios/verify-ios-erased-storage.py',
          context.simulator.udid,
          reportPath,
          join(caseDirectory, 'erased-storage.json'),
        ],
        { logPath: join(caseDirectory, 'erased-storage.log'), signal: context.interrupted },
      );
    case 'deleted-account-key-absent': {
      const erasure = reportFields.remoteErasure;
      const ownerId =
        erasure && typeof erasure === 'object' && 'ownerId' in erasure
          ? erasure.ownerId
          : undefined;
      return checkDeletedAccountKeyAbsent(context, caseDirectory, ownerId);
    }
    default: {
      const unhandled: never = check;
      throw new Error(`Unknown simulator check ${String(unhandled)}`);
    }
  }
}

async function runCaseTest(
  suiteCase: SuiteCase,
  context: SuiteContext,
  caseDirectory: string,
): Promise<{ attempt: AppTestAttempt; resultPath: string }> {
  const { method } = suiteCase;
  const resultPath = join(caseDirectory, 'test.xcresult');
  const logPath = join(caseDirectory, 'xcodebuild.log');
  try {
    await runTestMethod({
      scheme: suiteCase.scheme,
      method,
      udid: context.simulator.udid,
      resultPath,
      logPath,
      signal: context.interrupted,
      runnerVariables: {
        ...suiteRunnerVariables(context.setup),
        ...seededSessionRunnerVariables(suiteCase.seededSession),
      },
    });
  } catch (error) {
    if (!(error instanceof TestRunPastWallClockError)) throw error;
    await writeIdleStallStarts(caseDirectory, await readFile(logPath, 'utf8'));
    return { attempt: { type: 'past-wall-clock', method, reason: error.message }, resultPath };
  }
  const logText = await readFile(logPath, 'utf8');
  await writeIdleStallStarts(caseDirectory, logText);
  try {
    const outcome = await readTestOutcome({ resultPath, scheme: suiteCase.scheme, method });
    return { attempt: { type: 'ran', method, outcome, logText }, resultPath };
  } catch (error) {
    const reason = `${failureText(error)}; see ${logPath}`;
    return { attempt: { type: 'unreadable', method, reason }, resultPath };
  }
}

/** Which account the case started signed in as, and whether the app kept that session itself. */
function seededSessionEvidence(seed: SessionSeed, switchboard: ApiSwitchboard) {
  const delivery = switchboard.seedDelivery();
  if (!delivery) throw new Error('The switchboard lost the seeded session before the case ended');
  return { accountId: seed.accountId, ...delivery };
}

async function collectFailure(failures: string[], step: () => Promise<void> | void) {
  try {
    await step();
  } catch (error) {
    failures.push(failureText(error));
  }
}

/** Runs one attempt of a case on its own server, fixture and clean app, and every check that follows it. */
async function runCase(
  suiteCase: SuiteCase,
  context: SuiteContext,
): Promise<SuiteCaseAttempt<CaseAttemptResult>> {
  const caseDirectory = resolve(context.runDirectory, suiteCase.name);
  const failures: string[] = [];
  const judged: { verdict?: AppTestVerdict } = {};
  await resetAppState(context.simulator);
  await installApp(context.simulator, builtAppPath);
  await assertAppTargets(await installedAppBundle(context.simulator), context.switchboard.origin);
  const server = await startSuiteServer(caseDirectory, context.jevKey);
  const cleanups: (() => Promise<void> | void)[] = [() => server.stop()];

  try {
    const fixture = await startFixture(suiteCase.fixture, server);
    cleanups.unshift(fixture.close);
    const cardFile = suiteCase.file
      ? await writeSyntheticCardFile(
          await syntheticFileDirectory(context.simulator),
          suiteCase.file,
        )
      : undefined;
    if (cardFile) cleanups.push(() => rm(cardFile.path, { force: true }));

    const seed = suiteCase.seededSession
      ? await startSeededSession(suiteCase.seededSession, server.origin)
      : undefined;
    context.switchboard.routeTo(fixture.origin, seed);
    const { attempt, resultPath } = await runCaseTest(suiteCase, context, caseDirectory);
    const seededSession = seed && seededSessionEvidence(seed, context.switchboard);
    context.switchboard.disconnect();

    const verdict = judgeAppTestAttempt(attempt);
    judged.verdict = verdict;
    if (verdict.type !== 'passed') failures.push(verdict.reason);
    if (attempt.type !== 'ran')
      return { result: attemptResult(suiteCase, failures), verdict: judged.verdict };
    const { outcome } = attempt;
    await collectFailure(failures, async () =>
      assertAppTargets(await installedAppBundle(context.simulator), context.switchboard.origin),
    );
    await collectFailure(failures, fixture.assertObserved);
    if (seededSession && !seededSession.delivered)
      failures.push('The app never sent the seeded session back from its own cookie store');
    failures.push(...missingResponses(suiteCase.requiredResponses ?? [], server.httpTrace()));

    const reportFields = fixture.reportFields();
    const reportPath = join(caseDirectory, 'report.json');
    await writeFile(
      reportPath,
      JSON.stringify(
        {
          suite: suiteCase.name,
          requiredMethod: suiteCase.method,
          categoryProvider: jevModel,
          simulator: context.simulator,
          sourceSha256: await sha256Of(swiftTestSources[0]),
          ...context.buildFields,
          ...reportFields,
          ...(seededSession ? { seededSession } : {}),
          httpTrace: server.httpTrace(),
          fileFixture: cardFile,
          dbPath: server.databasePath,
          serverLogPath: server.logPath,
          resultPath,
          summary: outcome.summary,
          testNodes: outcome.testNodes,
          createdAt: new Date().toISOString(),
          provenance:
            'Synthetic accounts, transactions and files; the real Jev behind a non-production key; actual iOS simulator and native app; per-test server and ledger',
        },
        null,
        2,
      ) + '\n',
    );

    if (failures.length)
      return { result: attemptResult(suiteCase, failures), verdict: judged.verdict };

    for (const check of suiteCase.simulatorChecks ?? [])
      await collectFailure(failures, () =>
        runSimulatorCheck({ check, context, caseDirectory, reportPath, reportFields }),
      );
    if (suiteCase.verifier) {
      const verifier = suiteCase.verifier;
      await collectFailure(failures, () =>
        runLogged(
          process.execPath,
          ['--import', 'tsx', verifier, reportPath, join(caseDirectory, 'verification.json')],
          { logPath: join(caseDirectory, 'verification.log'), signal: context.interrupted },
        ),
      );
    }
  } catch (error) {
    failures.push(failureText(error));
  } finally {
    context.switchboard.disconnect();
    for (const cleanup of cleanups) await collectFailure(failures, cleanup);
  }

  return { result: attemptResult(suiteCase, failures), verdict: judged.verdict };
}

function attemptResult(suiteCase: SuiteCase, failures: string[]): CaseAttemptResult {
  return { name: suiteCase.name, method: suiteCase.method, passed: !failures.length, failures };
}

/** Erases and reboots the suite simulator, whose idle handling a stall leaves suspect; the case reinstalls the app. */
async function restartSuiteSimulator(context: SuiteContext): Promise<void> {
  const { target, simulator, interrupted, setup } = context;
  const restarted = await prepareSuiteSimulator(target, interrupted, setup.keyboard);
  if (restarted.udid !== simulator.udid)
    throw new Error(`${restarted.name} came back as ${restarted.udid}, not ${simulator.udid}`);
}

async function runCaseWithStallRetry(options: {
  suiteCase: SuiteCase;
  context: SuiteContext;
  retriedCases: number;
}): Promise<CaseResult> {
  const { suiteCase, context, retriedCases } = options;
  const caseDirectory = resolve(context.runDirectory, suiteCase.name);
  return runWithStallRetry({
    runAttempt: () => runCase(suiteCase, context),
    keepStalledAttempt: async attempt => {
      const evidenceDirectory = await keepStalledAttempt(caseDirectory, attempt);
      console.error(
        `↻ ${suiteCase.name} stalled on attempt ${String(attempt)}; records kept in ${evidenceDirectory}; running it again on a restarted simulator`,
      );
      return evidenceDirectory;
    },
    restartSimulator: () => restartSuiteSimulator(context),
    isInterrupted: () => context.interrupted.aborted,
    retriedCases,
  });
}

async function writeRunSummary(options: {
  runDirectory: string;
  simulator: SuiteSimulator | undefined;
  experiment: StallExperiment | undefined;
  cases: readonly SuiteCase[];
  results: readonly CaseResult[];
}): Promise<void> {
  const swiftSources = Object.fromEntries(
    await Promise.all(swiftTestSources.map(async path => [path, await sha256Of(path)])),
  );
  const summary = {
    simulator: options.simulator,
    experiment: options.experiment ?? null,
    swiftSources,
    selected: options.cases.map(({ name }) => name),
    stallRetried: stallRetriedCases(options.results),
    idleStalls: await summarizeIdleStalls(options.runDirectory, options.results),
    results: options.results,
  };
  await writeFile(
    join(options.runDirectory, 'summary.json'),
    JSON.stringify(summary, null, 2) + '\n',
  );
}

/** Runs the cases on one build and one erased simulator, and writes the run's summary whatever happens. */
async function runSuite(options: {
  target: SimulatorTarget;
  cases: readonly SuiteCase[];
  runDirectory: string;
  ruby: string;
  experiment: StallExperiment | undefined;
  interrupted: AbortSignal;
  jevKey: string;
}): Promise<CaseResult[]> {
  const { target, cases, runDirectory, ruby, experiment, interrupted, jevKey } = options;
  const setup = stallExperimentSetup(experiment);
  const switchboard = await startApiSwitchboard(iosSuiteApiPort);
  const results: CaseResult[] = [];
  const prepared: { simulator?: SuiteSimulator } = {};

  try {
    const simulator = await prepareSuiteSimulator(target, interrupted, setup.keyboard);
    prepared.simulator = simulator;
    console.error(`iOS suite on ${simulator.name} (${simulator.udid}); records in ${runDirectory}`);
    const buildFields = await buildSimulatorTestApp({
      logDirectory: runDirectory,
      simulator,
      origin: switchboard.origin,
      ruby,
      schemes: ['SpeelyUITests', 'SpeelyCryptoTests'],
      authFields: setup.authFields,
      interrupted,
    });
    const context: SuiteContext = {
      runDirectory,
      target,
      simulator,
      switchboard,
      buildFields,
      setup,
      interrupted,
      jevKey,
    };

    for (const suiteCase of cases) {
      if (interrupted.aborted) break;
      console.error(`▶ ${suiteCase.name} (${suiteCase.method})`);
      const result = await runCaseWithStallRetry({
        suiteCase,
        context,
        retriedCases: stallRetriedCases(results).length,
      });
      results.push(result);
      console.error(`${result.passed ? '✓' : '✗'} ${suiteCase.name}`);
      for (const failure of result.failures) console.error(`    ${failure}`);
    }
  } finally {
    try {
      await writeRunSummary({
        runDirectory,
        simulator: prepared.simulator,
        experiment,
        cases,
        results,
      });
      await switchboard.close();
    } finally {
      if (prepared.simulator) await releaseSuiteSimulator(prepared.simulator);
    }
  }
  return results;
}

if (process.platform !== 'darwin') throw new Error('The iOS suite needs macOS with Xcode.');

const jevKey = requireJevKey(process.env, 'The iOS suite');

const { values: options } = parseArgs({
  options: {
    only: { type: 'string' },
    ruby: { type: 'string' },
    experiment: { type: 'string' },
    device: { type: 'string' },
  },
});

const device = suiteDeviceSchema.parse(options.device);

const experiment =
  options.experiment === undefined ? undefined : stallExperimentSchema.parse(options.experiment);

const cases = selectedCases(options.only);

const runDirectory = resolve('reports/ios-suite', String(Date.now()));

await mkdir(runDirectory, { recursive: true });

const interrupted = new AbortController();

const startedOn = await readSuiteCheckout(process.cwd());

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => interrupted.abort());

const results = await runSuite({
  target: suiteSimulators[device],
  cases,
  runDirectory,
  ruby: options.ruby ?? 'ruby',
  experiment,
  interrupted: interrupted.signal,
  jevKey,
});

const failed = results.filter(result => !result.passed);

const notRun = cases.length - results.length;

const stallRetried = stallRetriedCases(results);

console.error(
  `${results.length - failed.length} passed, ${failed.length} failed, ${notRun} not run; ${runDirectory}`,
);

console.error(describeSuiteStallRetries({ retried: stallRetried, ranCount: results.length }));

const decision = iosSuiteOutcome({
  device,
  only: options.only,
  experiment,
  interrupted: interrupted.signal.aborted,
  ranCount: results.length,
  casesCount: cases.length,
  allPassed: failed.length === 0,
  stallRetried,
});

console.error(
  describeSuiteRunRecording(
    await recordDecidedSuiteRun({
      repositoryDirectory: process.cwd(),
      suite: 'ios-simulator',
      startedOn,
      decision,
      finishedAt: new Date(),
    }),
  ),
);

if (failed.length || notRun) process.exitCode = 1;
