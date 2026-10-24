import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { jevModel } from '../../../domain/jev-model';
import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';
import { startApiSwitchboard, type ApiSwitchboard } from './api-switchboard';
import { assertAppTargets } from './ios-app-origin';
import { writeSyntheticCardFile } from './ios-file-fixture';
import {
  appDataContainer,
  installApp,
  installedAppBundle,
  prepareSuiteSimulator,
  releaseSuiteSimulator,
  resetAppState,
  syntheticFileDirectory,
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
import { requireJevKey } from '../../operations/jev-key';
import {
  describeSuiteRunRecording,
  readSuiteCheckout,
  recordSuiteRun,
  type SuiteCheckout,
  type SuiteRunRecording,
} from '../suite-runs';
import {
  buildForTesting,
  builtAppPath,
  readTestOutcome,
  runLogged,
  runTestMethod,
  type TestOutcome,
} from './xcode-tests';

/** The switchboard's fixed loopback port, which the suite's app build is pointed at. */
const iosSuiteApiPort = 8796;

const deletedOwnerFixtureName = 'speely-test-deleted-owner.txt';

const swiftTestSources = [
  'ios/App/SpeelyUITests/SpeelyUITests.swift',
  'ios/App/SpeelyCryptoTests/SpeelyCryptoTests.swift',
] as const;

type CaseResult = { name: string; method: string; passed: boolean; failures: string[] };

type SuiteContext = {
  runDirectory: string;
  simulator: SuiteSimulator;
  switchboard: ApiSwitchboard;
  buildFields: Record<string, unknown>;
  interrupted: AbortSignal;
  jevKey: string;
};

async function sha256Of(path: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
}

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

/** Builds the web assets for the switchboard's origin, the app and both test bundles, once. */
async function buildSuiteApp(context: {
  runDirectory: string;
  simulator: SuiteSimulator;
  origin: string;
  ruby: string;
  interrupted: AbortSignal;
}): Promise<Record<string, unknown>> {
  const { runDirectory, simulator, origin, ruby, interrupted } = context;
  await runLogged(process.execPath, ['--import', 'tsx', 'scripts/build/native-debug.ts'], {
    logPath: join(runDirectory, 'native-debug.log'),
    signal: interrupted,
    env: { ...process.env, SPEELY_NATIVE_PLATFORM: 'ios', SPEELY_API_ORIGIN: origin },
  });
  const webBuildEvidence: unknown = JSON.parse(
    await readFile('ios/App/App/public/speely-web-build.json', 'utf8'),
  );
  await verifyRecordedWebBuildEvidence(webBuildEvidence);
  // Loads setup-ios-tests.rb too: both test targets and schemes exist after it.
  await runLogged(ruby, ['scripts/build/setup-ios-crypto-tests.rb'], {
    logPath: join(runDirectory, 'setup-tests.log'),
    signal: interrupted,
  });
  for (const scheme of ['SpeelyUITests', 'SpeelyCryptoTests'] as const)
    await buildForTesting({
      scheme,
      udid: simulator.udid,
      logPath: join(runDirectory, `build-${scheme}.log`),
      signal: interrupted,
    });
  await assertAppTargets(builtAppPath, origin);

  return {
    webBuildEvidence,
    nativeHttpSha256: await sha256Of(
      'node_modules/@capacitor/ios/Capacitor/Capacitor/Plugins/HttpRequestHandler.swift',
    ),
    patchScriptSha256: await sha256Of('scripts/build/patch-native.mjs'),
  };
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
): Promise<TestOutcome & { resultPath: string }> {
  const resultPath = join(caseDirectory, 'test.xcresult');
  const logPath = join(caseDirectory, 'xcodebuild.log');
  await runTestMethod({
    scheme: suiteCase.scheme,
    method: suiteCase.method,
    udid: context.simulator.udid,
    resultPath,
    logPath,
    signal: context.interrupted,
  });
  try {
    const outcome = await readTestOutcome({
      resultPath,
      scheme: suiteCase.scheme,
      method: suiteCase.method,
    });
    return { ...outcome, resultPath };
  } catch (error) {
    throw new Error(`No readable test result (${failureText(error)}); see ${logPath}`);
  }
}

async function collectFailure(failures: string[], step: () => Promise<void> | void) {
  try {
    await step();
  } catch (error) {
    failures.push(failureText(error));
  }
}

/** Runs one case on its own server, fixture and clean app, and every check that follows it. */
async function runCase(suiteCase: SuiteCase, context: SuiteContext): Promise<CaseResult> {
  const caseDirectory = resolve(context.runDirectory, suiteCase.name);
  const failures: string[] = [];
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

    context.switchboard.routeTo(fixture.origin);
    const outcome = await runCaseTest(suiteCase, context, caseDirectory);
    context.switchboard.disconnect();

    if (outcome.methodResult !== 'Passed')
      failures.push(`${suiteCase.method} ${outcome.methodResult}, not Passed`);
    await collectFailure(failures, async () =>
      assertAppTargets(await installedAppBundle(context.simulator), context.switchboard.origin),
    );
    await collectFailure(failures, fixture.assertObserved);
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
          httpTrace: server.httpTrace(),
          fileFixture: cardFile,
          dbPath: server.databasePath,
          serverLogPath: server.logPath,
          resultPath: outcome.resultPath,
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
      return { name: suiteCase.name, method: suiteCase.method, passed: false, failures };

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

  return { name: suiteCase.name, method: suiteCase.method, passed: !failures.length, failures };
}

async function writeRunSummary(options: {
  runDirectory: string;
  simulator: SuiteSimulator | undefined;
  cases: readonly SuiteCase[];
  results: readonly CaseResult[];
}): Promise<void> {
  const swiftSources = Object.fromEntries(
    await Promise.all(swiftTestSources.map(async path => [path, await sha256Of(path)])),
  );
  const summary = {
    simulator: options.simulator,
    swiftSources,
    selected: options.cases.map(({ name }) => name),
    results: options.results,
  };
  await writeFile(
    join(options.runDirectory, 'summary.json'),
    JSON.stringify(summary, null, 2) + '\n',
  );
}

/** Runs the cases on one build and one erased simulator, and writes the run's summary whatever happens. */
async function runSuite(options: {
  cases: readonly SuiteCase[];
  runDirectory: string;
  ruby: string;
  interrupted: AbortSignal;
  jevKey: string;
}): Promise<CaseResult[]> {
  const { cases, runDirectory, ruby, interrupted, jevKey } = options;
  const switchboard = await startApiSwitchboard(iosSuiteApiPort);
  const results: CaseResult[] = [];
  const prepared: { simulator?: SuiteSimulator } = {};

  try {
    const simulator = await prepareSuiteSimulator();
    prepared.simulator = simulator;
    console.error(`iOS suite on ${simulator.name} (${simulator.udid}); records in ${runDirectory}`);
    const buildFields = await buildSuiteApp({
      runDirectory,
      simulator,
      origin: switchboard.origin,
      ruby,
      interrupted,
    });
    const context: SuiteContext = {
      runDirectory,
      simulator,
      switchboard,
      buildFields,
      interrupted,
      jevKey,
    };

    for (const suiteCase of cases) {
      if (interrupted.aborted) break;
      console.error(`▶ ${suiteCase.name} (${suiteCase.method})`);
      const result = await runCase(suiteCase, context);
      results.push(result);
      console.error(`${result.passed ? '✓' : '✗'} ${suiteCase.name}`);
      for (const failure of result.failures) console.error(`    ${failure}`);
    }
  } finally {
    try {
      await writeRunSummary({ runDirectory, simulator: prepared.simulator, cases, results });
      await switchboard.close();
    } finally {
      if (prepared.simulator) await releaseSuiteSimulator(prepared.simulator);
    }
  }
  return results;
}

/** A full run that finished leaves its outcome on its commit, for the staging run's same-commit gate. */
async function recordFullRun(options: {
  only: string | undefined;
  startedOn: SuiteCheckout;
  interrupted: AbortSignal;
  results: readonly CaseResult[];
  casesCount: number;
}): Promise<SuiteRunRecording> {
  const { only, startedOn, interrupted, results, casesCount } = options;
  if (only !== undefined)
    return { type: 'not-recorded', reason: '--only ran a subset of the cases' };
  if (interrupted.aborted) return { type: 'not-recorded', reason: 'the run was interrupted' };
  if (results.length === 0) return { type: 'not-recorded', reason: 'no case ran' };
  const passed = results.length === casesCount && results.every(result => result.passed);
  return recordSuiteRun({
    repositoryDirectory: process.cwd(),
    suite: 'ios-simulator',
    startedOn,
    outcome: passed ? 'passed' : 'failed',
    finishedAt: new Date(),
  });
}

if (process.platform !== 'darwin') throw new Error('The iOS suite needs macOS with Xcode.');

const jevKey = requireJevKey(process.env, 'The iOS suite');

const { values: options } = parseArgs({
  options: { only: { type: 'string' }, ruby: { type: 'string' } },
});

const cases = selectedCases(options.only);

const runDirectory = resolve('reports/ios-suite', String(Date.now()));

await mkdir(runDirectory, { recursive: true });

const interrupted = new AbortController();

const startedOn = await readSuiteCheckout(process.cwd());

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => interrupted.abort());

const results = await runSuite({
  cases,
  runDirectory,
  ruby: options.ruby ?? 'ruby',
  interrupted: interrupted.signal,
  jevKey,
});

const failed = results.filter(result => !result.passed);

const notRun = cases.length - results.length;

console.error(
  `${results.length - failed.length} passed, ${failed.length} failed, ${notRun} not run; ${runDirectory}`,
);

console.error(
  describeSuiteRunRecording(
    await recordFullRun({
      only: options.only,
      startedOn,
      interrupted: interrupted.signal,
      results,
      casesCount: cases.length,
    }),
  ),
);

if (failed.length || notRun) process.exitCode = 1;
