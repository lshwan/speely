import { existsSync } from 'node:fs';
import { readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { z } from 'zod';
import {
  isolatePhone,
  phoneFactsSchema,
  pointPhoneAtServer,
  pushFixtures,
  readPhoneFacts,
  readReverseTargetBefore,
  removeSessionFiles,
  restorePhoneSettings,
  restoreReverseMapping,
  restoreSmsGrant,
  stopSpeely,
  type PhoneFacts,
  type PhoneRoute,
  type SessionAdb,
} from './android-phone-setup';
import {
  keyboardStateSchema,
  readKeyboardState,
  restoreKeyboard,
  switchToSessionKeyboard,
  type KeyboardState,
} from './session-keyboard';
import { createTeardown, type Teardown, type TeardownFailure } from './session-teardown';
import type { FixtureFile } from './synthetic-fixtures';

/** A plan an older harness wrote, before the API route had a type: it always meant an adb reverse mapping. */
function adoptLegacyPlan(plan: unknown): unknown {
  if (typeof plan !== 'object' || plan === null || 'apiRoute' in plan) return plan;
  const { reverseTargetBefore, ...rest } = z.record(z.string(), z.unknown()).parse(plan);
  return { ...rest, apiRoute: { type: 'adb-reverse', targetBefore: reverseTargetBefore } };
}

const currentPhoneRestorePlanSchema = z
  .object({
    serial: z.string().regex(/^[\w.:-]+$/),
    facts: phoneFactsSchema,
    keyboard: keyboardStateSchema,
    /** How the app reached the session's server; only an adb reverse mapping has anything to put back. */
    apiRoute: z.discriminatedUnion('type', [
      z
        .object({
          type: z.literal('adb-reverse'),
          targetBefore: z
            .string()
            .regex(/^tcp:\d+$/)
            .optional(),
        })
        .strict(),
      z.object({ type: z.literal('built-in-origin') }).strict(),
    ]),
  })
  .strict();

/** Everything the session changes on the phone, as it was before: written before the first change, for recovery. */
export const phoneRestorePlanSchema = z.preprocess(adoptLegacyPlan, currentPhoneRestorePlanSchema);

export type PhoneRestorePlan = z.infer<typeof phoneRestorePlanSchema>;

export type PlannedApiRoute = PhoneRestorePlan['apiRoute'];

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

async function parsePlanFile(path: string): Promise<PhoneRestorePlan> {
  try {
    return phoneRestorePlanSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  } catch (error) {
    throw new Error(
      `${path} is not a restore plan this harness can read; put that phone back by hand, then remove the file`,
      { cause: error },
    );
  }
}

/** The plan a session left behind, `restored` when it was already put back, or `missing`. */
export async function readPhoneRestorePlan(
  reportDirectory: string,
): Promise<
  { type: 'pending'; plan: PhoneRestorePlan } | { type: 'restored' } | { type: 'missing' }
> {
  if (!existsSync(reportDirectory)) throw new Error(`No such report directory: ${reportDirectory}`);
  const path = join(reportDirectory, planFile);
  if (existsSync(path)) return { type: 'pending', plan: await parsePlanFile(path) };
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
  route: PhoneRoute;
}): Promise<{ facts: PhoneFacts; keyboard: KeyboardState; apiRoute: PlannedApiRoute }> {
  const { adb, reportDirectory, route } = options;
  const [unrestored] = await unrestoredSessionsFor(reportDirectory, adb.serial);
  if (unrestored !== undefined)
    throw new Error(
      `An earlier session never put ${adb.serial} back; first run: ${restorePhoneCommand(unrestored)}`,
    );
  const facts = await readPhoneFacts(adb);
  const keyboard = await readKeyboardState(adb);
  const apiRoute: PlannedApiRoute =
    route.type === 'adb-reverse'
      ? {
          type: 'adb-reverse',
          targetBefore: await readReverseTargetBefore(adb, route.serverPort),
        }
      : { type: 'built-in-origin' };
  await writePhoneRestorePlan(reportDirectory, { serial: adb.serial, facts, keyboard, apiRoute });
  process.stderr.write(
    `Phone values saved; if this harness dies before teardown, run: ${restorePhoneCommand(reportDirectory)}\n`,
  );
  return { facts, keyboard, apiRoute };
}

// A session app still running would reach whatever the port maps to next: the owner's live beta.
async function restoreReverseMappingWithSpeelyStopped(
  adb: SessionAdb,
  targetBefore: string | undefined,
): Promise<void> {
  await stopSpeely(adb);
  await restoreReverseMapping(adb, targetBefore);
}

/** Points the app's port at the session server; its restore is deferred first, so a refusal halfway is undone too. */
export async function redirectPhoneToSession(options: {
  adb: SessionAdb;
  teardown: Teardown;
  serverPort: number;
  reverseTargetBefore: string | undefined;
}): Promise<void> {
  const { adb, teardown, serverPort, reverseTargetBefore } = options;
  teardown.defer(phoneRestoreSteps.reverseMapping, () =>
    restoreReverseMappingWithSpeelyStopped(adb, reverseTargetBefore),
  );
  await pointPhoneAtServer(adb, serverPort);
}

/**
 * Takes the owner's data off screen: the SMS grant, the settings and the keyboard. Every restore is deferred
 * before its change, so a change that fails halfway is still undone by teardown.
 */
export async function isolateOwnerData(options: {
  adb: SessionAdb;
  teardown: Teardown;
  facts: PhoneFacts;
  keyboard: KeyboardState;
}): Promise<void> {
  const { adb, teardown, facts, keyboard } = options;
  // Its own step, after the settings step in teardown's reverse order: a failed setting never skips the capture check.
  teardown.defer(phoneRestoreSteps.smsGrant, () => restoreSmsGrant(adb, facts));
  teardown.defer(phoneRestoreSteps.settings, () => restorePhoneSettings(adb, facts));
  teardown.defer(phoneRestoreSteps.keyboard, () => restoreKeyboard(adb, keyboard));
  await isolatePhone(adb, facts);
  await switchToSessionKeyboard(adb, keyboard);
}

/** Pushes the fixtures to the phone; their removal is deferred first, so a push that fails halfway is cleaned up. */
export async function pushSessionFiles(options: {
  adb: SessionAdb;
  teardown: Teardown;
  fixturesDirectory: string;
  fixtures: ReadonlyArray<FixtureFile>;
}): Promise<void> {
  const { adb, teardown, fixturesDirectory, fixtures } = options;
  teardown.defer(phoneRestoreSteps.sessionFiles, () => removeSessionFiles(adb));
  await pushFixtures(adb, fixturesDirectory, fixtures);
}

/**
 * How far the session's phone setup got: `unchanged` before its first change to the phone, `changing` once it
 * started, `completed` when it ran to its end. Setup cut short may have left a change its own undo missed.
 */
export type PhoneSetupProgress = 'unchanged' | 'changing' | 'completed';

/**
 * After teardown: marks the plan restored when setup completed and every step that puts the phone back
 * succeeded, or never changed the phone at all; otherwise keeps it for `restore-phone.ts` and says why.
 */
export async function settlePhoneRestore(
  reportDirectory: string,
  options: { teardownFailures: ReadonlyArray<TeardownFailure>; phoneSetup: PhoneSetupProgress },
): Promise<'restored' | 'needs-restore-phone' | 'phone-untouched'> {
  const saved = await readPhoneRestorePlan(reportDirectory);
  if (saved.type !== 'pending') return 'phone-untouched';
  if (options.phoneSetup === 'unchanged') {
    await markPhoneRestored(reportDirectory);
    return 'phone-untouched';
  }
  const phoneStepFailed = options.teardownFailures.some(failure =>
    phoneRestoreStepLabels.has(failure.label),
  );
  if (phoneStepFailed) {
    process.stderr.write(
      `Teardown did not put the phone back; run: ${restorePhoneCommand(reportDirectory)}\n`,
    );
    return 'needs-restore-phone';
  }
  if (options.phoneSetup === 'changing') {
    process.stderr.write(
      `Setup ended early, after changing the phone; as a precaution, run: ${restorePhoneCommand(reportDirectory)}\n`,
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
 * settings, the session files, the SMS grant (only once capture is shown off), and last the adb reverse
 * mapping, with Speely stopped first, as the session's own teardown does (a session that left the mapping alone
 * has none to put back).
 * Returns the steps that failed.
 */
export async function restorePhoneFromPlan(
  adb: SessionAdb,
  plan: PhoneRestorePlan,
): Promise<ReadonlyArray<TeardownFailure>> {
  const steps = createTeardown();
  const { apiRoute } = plan;
  // Teardown runs its steps in reverse: the reverse mapping is deferred first so it runs last.
  if (apiRoute.type === 'adb-reverse')
    steps.defer(phoneRestoreSteps.reverseMapping, () =>
      restoreReverseMappingWithSpeelyStopped(adb, apiRoute.targetBefore),
    );
  steps.defer(phoneRestoreSteps.smsGrant, () => restoreSmsGrant(adb, plan.facts));
  steps.defer(phoneRestoreSteps.sessionFiles, () => removeSessionFiles(adb));
  steps.defer(phoneRestoreSteps.settings, () => restorePhoneSettings(adb, plan.facts));
  steps.defer(phoneRestoreSteps.keyboard, () => restoreKeyboard(adb, plan.keyboard));
  return steps.run();
}
