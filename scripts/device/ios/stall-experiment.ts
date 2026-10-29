import { z } from 'zod';
import {
  suiteAuthFieldsVariable,
  type SuiteAuthFields,
} from '../../build/suite-auth-fields-plugin';
import type { SuiteKeyboard } from './ios-simulator';

/**
 * One suspect of the auth-form idle stall removed per run: WebKit's contact and card AutoFill on
 * the simulator, the auth inputs' autocomplete and email type in the suite's build, or on top of
 * that the password input's type, which makes WebKit see a credential form.
 */
export const stallExperimentSchema = z.enum([
  'form-autofill-off',
  'bare-auth-fields',
  'text-auth-password',
]);

export type StallExperiment = z.infer<typeof stallExperimentSchema>;

export type StallExperimentSetup = { keyboard: SuiteKeyboard; authFields: SuiteAuthFields };

const experimentSetups: Readonly<Record<StallExperiment, StallExperimentSetup>> = Object.freeze({
  'form-autofill-off': { keyboard: 'quiet-without-form-autofill', authFields: 'product' },
  'bare-auth-fields': { keyboard: 'quiet', authFields: 'bare' },
  'text-auth-password': { keyboard: 'quiet', authFields: 'bare-text-password' },
});

const suiteSetup: StallExperimentSetup = Object.freeze({
  keyboard: 'quiet',
  authFields: 'product',
});

export function stallExperimentSetup(
  experiment: StallExperiment | undefined,
): StallExperimentSetup {
  return experiment === undefined ? suiteSetup : experimentSetups[experiment];
}

/** What SpeelyUITests reads to find the auth password as the build made it: secure or plain text. */
export function suiteRunnerVariables(setup: StallExperimentSetup): Record<string, string> {
  return { [suiteAuthFieldsVariable]: setup.authFields };
}
