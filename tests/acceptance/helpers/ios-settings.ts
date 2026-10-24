import { z } from 'zod';
import {
  acceptanceSimulatorName,
  type SuiteSimulator,
} from '../../../scripts/device/ios/ios-simulator';
import { testRunWallClockSeconds } from '../../../scripts/device/ios/xcode-tests';
import type { SyntheticAccount } from '../../device/helpers/account-screens';

/** Set by the iOS global setup for the workers: the simulator it erased, booted and built for. */
export const acceptanceSimulatorVariable = 'SPEELY_IOS_ACCEPTANCE_SIMULATOR';

/**
 * About twice the longest healthy run recorded for an XCUITest (testNativeTableBatch, 316.6 s, in
 * docs/validation/ios-validation.md), so a stall ends early.
 */
export const acceptanceTestAllowanceSeconds = 660;

/** A case runs its XCUITest at most twice: once, and once more only after a stall. */
export const appTestAttempts = 2;

// The API set-up and read-back around the XCUITest runs, with rate-limit waits.
const caseApiChecksMs = 5 * 60 * 1000;

/** Every attempt's xcodebuild wall clock plus the case's API work. */
export const iosCaseTimeoutMs =
  appTestAttempts * testRunWallClockSeconds(acceptanceTestAllowanceSeconds) * 1000 +
  caseApiChecksMs;

/** Where the stall-retry reporter writes its one-line summary, for the staging run's last line. */
export const stallSummaryFileVariable = 'SPEELY_IOS_STALL_SUMMARY_FILE';

/** Optional Ruby with the xcodeproj gem, for the test-target setup scripts, as the local iOS suite takes it. */
export const rubyVariable = 'SPEELY_RUBY';

const simulatorSchema = z.object({ name: z.string(), udid: z.string(), runtime: z.string() });

/** The simulator global setup prepared; refuses any other, so a case never drives a user's simulator. */
export function admittedSimulator(env: Record<string, string | undefined>): SuiteSimulator {
  const recorded = env[acceptanceSimulatorVariable];
  if (!recorded)
    throw new Error(
      'Run the iOS acceptance cases through playwright.acceptance-ios.config.ts, whose global setup prepares the simulator',
    );
  const simulator = simulatorSchema.parse(JSON.parse(recorded));
  if (simulator.name !== acceptanceSimulatorName)
    throw new Error(`The iOS acceptance cases run only on ${acceptanceSimulatorName}`);
  return simulator;
}

/** What one case's XCUITest reads from its own process: the account the case created and will delete. */
export function caseRunnerVariables(options: {
  account: SyntheticAccount;
  changedPassword?: string;
}): Record<string, string> {
  const { account, changedPassword } = options;
  return {
    SPEELY_ACCEPTANCE_EMAIL: account.email,
    SPEELY_ACCEPTANCE_PASSWORD: account.password,
    ...(changedPassword === undefined
      ? {}
      : { SPEELY_ACCEPTANCE_CHANGED_PASSWORD: changedPassword }),
  };
}
