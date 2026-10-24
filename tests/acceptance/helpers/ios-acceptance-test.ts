import type { TestInfo } from '@playwright/test';
import { rm } from 'node:fs/promises';
import { assertAppTargets } from '../../../scripts/device/ios/ios-app-origin';
import {
  writeSyntheticCardFile,
  type SyntheticCardFile,
} from '../../../scripts/device/ios/ios-file-fixture';
import {
  installApp,
  installedAppBundle,
  resetAppState,
  syntheticFileDirectory,
  type SuiteSimulator,
} from '../../../scripts/device/ios/ios-simulator';
import {
  builtAppPath,
  readTestOutcome,
  runTestMethod,
} from '../../../scripts/device/ios/xcode-tests';
import type { SyntheticAccount } from '../../device/helpers/account-screens';
import { expect, test as acceptanceTest } from './acceptance-test';
import { admittedSimulator, caseRunnerVariables } from './ios-settings';

/** One XCUITest method driving the installed app, as the account the case created. */
export type AppTestRun = {
  method: string;
  account: SyntheticAccount;
  /** The password the test changes to; the case records it with the registry first. */
  changedPassword?: string;
  /** A synthetic card file the test picks in the Files app. */
  file?: SyntheticCardFile;
};

export type AcceptanceSimulator = {
  /** Runs the method once; anything but Passed fails the case. */
  runAppTest: (run: AppTestRun) => Promise<void>;
};

const appTestScheme = 'SpeelyUITests';

async function failureSummary(resultPath: string, method: string): Promise<string> {
  const outcome = await readTestOutcome({ resultPath, scheme: appTestScheme, method });
  if (outcome.methodResult === 'Passed') return '';
  const failures = (outcome.summary.testFailures ?? []).map(failure => failure.failureText);
  return [`${method} ${outcome.methodResult}, not Passed`, ...failures].join('\n');
}

async function runAppTest(
  run: AppTestRun,
  context: { simulator: SuiteSimulator; testInfo: TestInfo; signal: AbortSignal },
): Promise<void> {
  const { simulator, testInfo, signal } = context;
  const card = run.file
    ? await writeSyntheticCardFile(await syntheticFileDirectory(simulator), run.file)
    : undefined;
  const resultPath = testInfo.outputPath(`${run.method}.xcresult`);
  const logPath = testInfo.outputPath(`${run.method}.log`);
  try {
    await runTestMethod({
      scheme: appTestScheme,
      method: run.method,
      udid: simulator.udid,
      resultPath,
      logPath,
      signal,
      runnerVariables: caseRunnerVariables(run),
    });
    testInfo.annotations.push({ type: 'xcresult', description: resultPath });
    let failure: string;
    try {
      failure = await failureSummary(resultPath, run.method);
    } catch (error) {
      failure = `No readable test result (${error instanceof Error ? error.message : String(error)})`;
    }
    if (failure) {
      await testInfo.attach('xcodebuild-log', { path: logPath, contentType: 'text/plain' });
      throw new Error(failure);
    }
  } finally {
    if (card) await rm(card.path, { force: true });
  }
}

type IOSFixtures = { onSimulator: AcceptanceSimulator };

/** The acceptance fixtures plus the app global setup built for the deployment, freshly installed per case. */
export const test = acceptanceTest.extend<IOSFixtures>({
  onSimulator: async ({ target }, provideSimulator, testInfo) => {
    const simulator = admittedSimulator(process.env);
    const caseEnded = new AbortController();
    // Each case starts signed out, with no drafts, outbox or keys from the one before.
    await resetAppState(simulator);
    await installApp(simulator, builtAppPath);
    await assertAppTargets(await installedAppBundle(simulator), target.origin);
    try {
      await provideSimulator({
        runAppTest: run => runAppTest(run, { simulator, testInfo, signal: caseEnded.signal }),
      });
      await assertAppTargets(await installedAppBundle(simulator), target.origin);
    } finally {
      // A case cut off by its timeout must not leave xcodebuild driving the simulator into the next one.
      caseEnded.abort();
      await resetAppState(simulator);
    }
  },
});

export { expect };
