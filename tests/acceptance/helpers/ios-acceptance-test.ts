import type { TestInfo } from '@playwright/test';
import { readFile, rm } from 'node:fs/promises';
import { assertAppTargets } from '../../../scripts/device/ios/ios-app-origin';
import {
  writeSyntheticCardFile,
  type SyntheticCardFile,
  type WrittenCardFile,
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
  TestRunPastWallClockError,
} from '../../../scripts/device/ios/xcode-tests';
import type { SyntheticAccount } from '../../device/helpers/account-screens';
import { expect, test as acceptanceTest } from './acceptance-test';
import { settleAbandonedAccount } from './ios-abandoned-attempt';
import { signInStatus } from './ios-saved-records';
import type { AccountRegistry } from './synthetic-accounts';
import {
  acceptanceTestAllowanceSeconds,
  admittedSimulator,
  appTestAttempts,
  caseRunnerVariables,
} from './ios-settings';
import {
  assertAppTestPassed,
  judgeAppTestAttempt,
  type AppTestAttempt,
  type AppTestVerdict,
} from './ios-test-verdict';

/** The account one attempt's XCUITest runs as, and anything the case prepared with it. */
export type PreparedAccount = {
  account: SyntheticAccount;
  /** The password the test changes to; the case records it with the registry first. */
  changedPassword?: string;
};

/** One XCUITest method driving the installed app. */
export type AppTestRun<Prepared extends PreparedAccount> = {
  method: string;
  /** Creates the attempt's accounts: a retry after a stall starts again with fresh ones. */
  prepare: () => Promise<Prepared> | Prepared;
  /** A synthetic card file the test picks in the Files app. */
  file?: SyntheticCardFile;
};

/** The passing attempt's accounts, and the card file it imported. */
export type AppTestPass<Prepared extends PreparedAccount> = Prepared & {
  cardFile: WrittenCardFile | undefined;
};

export type AcceptanceSimulator = {
  /** Runs the method; anything but Passed fails the case, and only a stall is retried, once. */
  runAppTest: <Prepared extends PreparedAccount>(
    run: AppTestRun<Prepared>,
  ) => Promise<AppTestPass<Prepared>>;
};

type CaseContext = {
  simulator: SuiteSimulator;
  origin: string;
  testInfo: TestInfo;
  signal: AbortSignal;
  accounts: AccountRegistry;
};

const appTestScheme = 'SpeelyUITests';

/** Each attempt starts signed out, with no drafts, outbox or keys from the one before. */
async function installCleanApp(simulator: SuiteSimulator, origin: string): Promise<void> {
  await resetAppState(simulator);
  await installApp(simulator, builtAppPath);
  await assertAppTargets(await installedAppBundle(simulator), origin);
}

async function runAttempt(
  options: { method: string; prepared: PreparedAccount; attempt: number },
  context: CaseContext,
): Promise<AppTestAttempt> {
  const { method, prepared, attempt } = options;
  const resultPath = context.testInfo.outputPath(`${method}-attempt-${attempt}.xcresult`);
  const logPath = context.testInfo.outputPath(`${method}-attempt-${attempt}.log`);
  try {
    await runTestMethod({
      scheme: appTestScheme,
      method,
      udid: context.simulator.udid,
      resultPath,
      logPath,
      signal: context.signal,
      runnerVariables: caseRunnerVariables(prepared),
      allowanceSeconds: acceptanceTestAllowanceSeconds,
    });
  } catch (error) {
    if (error instanceof TestRunPastWallClockError)
      return { type: 'past-wall-clock', method, reason: error.message };
    throw error;
  }
  context.testInfo.annotations.push({ type: 'xcresult', description: resultPath });
  const logText = await readFile(logPath, 'utf8');
  try {
    const outcome = await readTestOutcome({ resultPath, scheme: appTestScheme, method });
    return { type: 'ran', method, outcome, logText };
  } catch (error) {
    return {
      type: 'unreadable',
      method,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

async function attemptAppTest<Prepared extends PreparedAccount>(
  run: AppTestRun<Prepared>,
  context: CaseContext & { attempt: number },
): Promise<{ verdict: AppTestVerdict; pass: AppTestPass<Prepared> }> {
  const prepared = await run.prepare();
  const cardFile = run.file
    ? await writeSyntheticCardFile(await syntheticFileDirectory(context.simulator), run.file)
    : undefined;
  try {
    const attempt = await runAttempt(
      { method: run.method, prepared, attempt: context.attempt },
      context,
    );
    return { verdict: judgeAppTestAttempt(attempt), pass: { ...prepared, cardFile } };
  } finally {
    if (cardFile) await rm(cardFile.path, { force: true });
  }
}

async function runAppTest<Prepared extends PreparedAccount>(
  run: AppTestRun<Prepared>,
  context: CaseContext,
): Promise<AppTestPass<Prepared>> {
  for (let attempt = 1; ; attempt++) {
    const { verdict, pass } = await attemptAppTest(run, { ...context, attempt });
    if (verdict.type === 'passed') return pass;
    if (verdict.type === 'failed' || attempt === appTestAttempts) {
      await context.testInfo.attach(`${run.method}-attempt-${attempt}-log`, {
        path: context.testInfo.outputPath(`${run.method}-attempt-${attempt}.log`),
        contentType: 'text/plain',
      });
      assertAppTestPassed(verdict);
    }
    // Recorded in the run's JSON report: a retried stall is visible, never silently green.
    context.testInfo.annotations.push({
      type: 'ios-stall-retry',
      description: `${run.method} stalled on attempt ${attempt} and ran again with fresh accounts: ${verdict.reason}`,
    });
    console.error(`${run.method} stalled; running it once more with fresh accounts`);
    // Reset first, so the stalled app cannot register or delete the account after it was judged.
    await installCleanApp(context.simulator, context.origin);
    await settleAbandonedAccount(pass, {
      accounts: context.accounts,
      signInStatus: credentials => signInStatus(context.origin, credentials),
    });
  }
}

type IOSFixtures = { onSimulator: AcceptanceSimulator };

/** The acceptance fixtures plus the app global setup built for the deployment, freshly installed per case. */
export const test = acceptanceTest.extend<IOSFixtures>({
  onSimulator: async ({ target, accounts }, provideSimulator, testInfo) => {
    const simulator = admittedSimulator(process.env);
    const caseEnded = new AbortController();
    const context = {
      simulator,
      origin: target.origin,
      testInfo,
      signal: caseEnded.signal,
      accounts,
    };
    await installCleanApp(simulator, target.origin);
    try {
      await provideSimulator({ runAppTest: run => runAppTest(run, context) });
      await assertAppTargets(await installedAppBundle(simulator), target.origin);
    } finally {
      // A case cut off by its timeout must not leave xcodebuild driving the simulator into the next one.
      caseEnded.abort();
      await resetAppState(simulator);
    }
  },
});

export { expect };
