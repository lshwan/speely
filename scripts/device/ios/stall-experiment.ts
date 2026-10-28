import { z } from 'zod';
import type { SuiteAuthFields } from '../../build/suite-auth-fields-plugin';
import type { SuiteKeyboard } from './ios-simulator';

/**
 * One suspect of the auth-form idle stall removed per run: WebKit's contact and card AutoFill on
 * the simulator, or the auth inputs' autocomplete and email type in the suite's build.
 */
export const stallExperimentSchema = z.enum(['form-autofill-off', 'bare-auth-fields']);

export type StallExperiment = z.infer<typeof stallExperimentSchema>;

export type StallExperimentSetup = { keyboard: SuiteKeyboard; authFields: SuiteAuthFields };

const experimentSetups: Readonly<Record<StallExperiment, StallExperimentSetup>> = Object.freeze({
  'form-autofill-off': { keyboard: 'quiet-without-form-autofill', authFields: 'product' },
  'bare-auth-fields': { keyboard: 'quiet', authFields: 'bare' },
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
