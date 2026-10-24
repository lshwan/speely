import { z } from 'zod';
import {
  acceptanceSimulatorName,
  type SuiteSimulator,
} from '../../../scripts/device/ios/ios-simulator';
import type { SyntheticAccount } from '../../device/helpers/account-screens';

/** Set by the iOS global setup for the workers: the simulator it erased, booted and built for. */
export const acceptanceSimulatorVariable = 'SPEELY_IOS_ACCEPTANCE_SIMULATOR';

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
