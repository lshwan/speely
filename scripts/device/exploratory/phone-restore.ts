import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
  phoneFactsSchema,
  removeSessionFiles,
  restorePhoneSettings,
  restoreReverseMapping,
  restoreSmsGrant,
  type SessionAdb,
} from './android-phone-setup';
import { keyboardStateSchema, restoreKeyboard } from './session-keyboard';
import { createTeardown, type TeardownFailure } from './session-teardown';

/** Everything the session changes on the phone, as it was before: written before the first change, for recovery. */
export const phoneRestorePlanSchema = z
  .object({
    serial: z.string().regex(/^[\w.:-]+$/),
    facts: phoneFactsSchema,
    keyboard: keyboardStateSchema,
    reverseTargetBefore: z
      .string()
      .regex(/^tcp:\d+$/)
      .optional(),
  })
  .strict();

export type PhoneRestorePlan = z.infer<typeof phoneRestorePlanSchema>;

const planFile = 'phone-restore.json';

const restoredPlanFile = 'phone-restore.restored.json';

export async function writePhoneRestorePlan(
  reportDirectory: string,
  plan: PhoneRestorePlan,
): Promise<void> {
  await writeFile(join(reportDirectory, planFile), `${JSON.stringify(plan, null, 2)}\n`);
}

/** The plan a session left behind, `restored` when it was already put back, or `missing`. */
export async function readPhoneRestorePlan(
  reportDirectory: string,
): Promise<
  { type: 'pending'; plan: PhoneRestorePlan } | { type: 'restored' } | { type: 'missing' }
> {
  const path = join(reportDirectory, planFile);
  if (existsSync(path))
    return {
      type: 'pending',
      plan: phoneRestorePlanSchema.parse(JSON.parse(await readFile(path, 'utf8'))),
    };
  return existsSync(join(reportDirectory, restoredPlanFile))
    ? { type: 'restored' }
    : { type: 'missing' };
}

/** Marks the phone as put back, so a later recovery run does not overwrite settings the owner changed since. */
export async function markPhoneRestored(reportDirectory: string): Promise<void> {
  await rename(join(reportDirectory, planFile), join(reportDirectory, restoredPlanFile));
}

/**
 * Puts the phone back as the plan recorded it, each step attempted even when another failed: the keyboard, the
 * settings, the fixtures, the adb reverse mapping, and last the SMS grant, only once capture is shown off.
 * Returns the steps that failed.
 */
export async function restorePhoneFromPlan(
  adb: SessionAdb,
  plan: PhoneRestorePlan,
): Promise<ReadonlyArray<TeardownFailure>> {
  const steps = createTeardown();
  // Teardown runs its steps in reverse: the SMS grant is deferred first so it runs last.
  steps.defer('capture check and SMS grant', () => restoreSmsGrant(adb, plan.facts));
  steps.defer('adb reverse mapping', () => restoreReverseMapping(adb, plan.reverseTargetBefore));
  steps.defer('session files on the phone', () => removeSessionFiles(adb));
  steps.defer('phone settings', () => restorePhoneSettings(adb, plan.facts));
  steps.defer("owner's keyboard", () => restoreKeyboard(adb, plan.keyboard));
  return steps.run();
}
