import { existsSync } from 'node:fs';
import { readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { z } from 'zod';
import {
  phoneFactsSchema,
  readPhoneFacts,
  readReverseTargetBefore,
  removeSessionFiles,
  restorePhoneSettings,
  restoreReverseMapping,
  restoreSmsGrant,
  type PhoneFacts,
  type SessionAdb,
} from './android-phone-setup';
import {
  keyboardStateSchema,
  readKeyboardState,
  restoreKeyboard,
  type KeyboardState,
} from './session-keyboard';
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

/** The teardown steps that put back what the plan records; the session and recovery use the same labels. */
export const phoneRestoreSteps = Object.freeze({
  smsGrant: 'capture check and SMS grant',
  reverseMapping: 'adb reverse mapping',
  sessionFiles: 'session files on the phone',
  settings: 'phone settings',
  keyboard: "owner's keyboard",
} as const);

const phoneRestoreStepLabels: ReadonlySet<string> = new Set(Object.values(phoneRestoreSteps));

export function restorePhoneCommand(reportDirectory: string): string {
  return `npx tsx scripts/device/exploratory/restore-phone.ts ${reportDirectory}`;
}

export async function writePhoneRestorePlan(
  reportDirectory: string,
  plan: PhoneRestorePlan,
): Promise<void> {
  // Parsed before writing: a plan recovery could not read must refuse the session before its first change.
  const checked = phoneRestorePlanSchema.parse(plan);
  await writeFile(join(reportDirectory, planFile), `${JSON.stringify(checked, null, 2)}\n`);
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

/** Other sessions' report directories beside this one whose plan for this phone was never put back. */
async function unrestoredSessionsFor(reportDirectory: string, serial: string): Promise<string[]> {
  const reportsRoot = dirname(reportDirectory);
  const sessions = (await readdir(reportsRoot, { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && entry.name !== basename(reportDirectory))
    .map(entry => join(reportsRoot, entry.name));
  const unrestored: string[] = [];
  for (const session of sessions) {
    const saved = await readPhoneRestorePlan(session);
    if (saved.type === 'pending' && saved.plan.serial === serial) unrestored.push(session);
  }
  return unrestored;
}

/**
 * Reads everything the session will change, changing nothing, and writes it as the restore plan. Refuses a
 * phone that an earlier session left unrestored: its values now would be that session's, not the owner's.
 */
export async function recordPhoneBeforeSession(options: {
  adb: SessionAdb;
  reportDirectory: string;
  serverPort: number;
}): Promise<{ facts: PhoneFacts; keyboard: KeyboardState; reverseTargetBefore?: string }> {
  const { adb, reportDirectory, serverPort } = options;
  const [unrestored] = await unrestoredSessionsFor(reportDirectory, adb.serial);
  if (unrestored !== undefined)
    throw new Error(
      `An earlier session never put ${adb.serial} back; first run: ${restorePhoneCommand(unrestored)}`,
    );
  const facts = await readPhoneFacts(adb);
  const keyboard = await readKeyboardState(adb);
  const reverseTargetBefore = await readReverseTargetBefore(adb, serverPort);
  await writePhoneRestorePlan(reportDirectory, {
    serial: adb.serial,
    facts,
    keyboard,
    reverseTargetBefore,
  });
  process.stderr.write(
    `Phone values saved; if this harness dies before teardown, run: ${restorePhoneCommand(reportDirectory)}\n`,
  );
  return { facts, keyboard, reverseTargetBefore };
}

/**
 * After teardown: marks the plan restored when every step that puts the phone back succeeded, or keeps it for
 * `restore-phone.ts` and says so.
 */
export async function settlePhoneRestore(
  reportDirectory: string,
  teardownFailures: ReadonlyArray<TeardownFailure>,
): Promise<'restored' | 'needs-restore-phone' | 'phone-untouched'> {
  const saved = await readPhoneRestorePlan(reportDirectory);
  if (saved.type !== 'pending') return 'phone-untouched';
  if (teardownFailures.some(failure => phoneRestoreStepLabels.has(failure.label))) {
    process.stderr.write(
      `Teardown did not put the phone back; run: ${restorePhoneCommand(reportDirectory)}\n`,
    );
    return 'needs-restore-phone';
  }
  await markPhoneRestored(reportDirectory);
  return 'restored';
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
  steps.defer(phoneRestoreSteps.smsGrant, () => restoreSmsGrant(adb, plan.facts));
  steps.defer(phoneRestoreSteps.reverseMapping, () =>
    restoreReverseMapping(adb, plan.reverseTargetBefore),
  );
  steps.defer(phoneRestoreSteps.sessionFiles, () => removeSessionFiles(adb));
  steps.defer(phoneRestoreSteps.settings, () => restorePhoneSettings(adb, plan.facts));
  steps.defer(phoneRestoreSteps.keyboard, () => restoreKeyboard(adb, plan.keyboard));
  return steps.run();
}
