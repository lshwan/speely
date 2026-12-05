import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { z } from 'zod';
import {
  screenshotBrightness,
  watchPostEraseBootScreen,
  type PostEraseBootScreen,
} from './post-erase-boot-screen';

const exec = promisify(execFile);

/** A simulator the tooling owns: created on first use, erased before and after every run, never a user's device. */
export type SimulatorTarget = { name: string; deviceType: string };

const iphoneDeviceType = 'com.apple.CoreSimulator.SimDeviceType.iPhone-16';

export const suiteDeviceSchema = z.enum(['iphone', 'ipad']).default('iphone');

export type SuiteDevice = z.output<typeof suiteDeviceSchema>;

/** The suite's own simulator per device class; the iPad is the 13-inch size App Store screenshots need. */
export const suiteSimulators: Readonly<Record<SuiteDevice, SimulatorTarget>> = Object.freeze({
  iphone: { name: 'Speely_iOS_Suite', deviceType: iphoneDeviceType },
  ipad: {
    name: 'Speely_iOS_Suite_iPad',
    deviceType: 'com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M4-8GB',
  },
});

/** The staging acceptance run's own simulator, so it never erases a local suite run's simulator. */
export const acceptanceSimulator: SimulatorTarget = Object.freeze({
  name: 'Speely_iOS_Acceptance',
  deviceType: iphoneDeviceType,
});

export function isSuiteSimulatorName(name: string): boolean {
  return Object.values(suiteSimulators).some(simulator => simulator.name === name);
}

const suiteRuntime = 'com.apple.CoreSimulator.SimRuntime.iOS-18-3';

const appBundleId = 'app.speely.diary';

const uiTestRunnerBundleId = 'app.speely.diary.uitests.xctrunner';

const syntheticFolderName = 'Speely Synthetic';

const deviceListSchema = z.object({
  devices: z.record(
    z.string(),
    z.array(z.object({ name: z.string(), udid: z.string(), state: z.string() })),
  ),
});

export type SuiteSimulator = { name: string; udid: string; runtime: string };

async function simctl(...args: string[]): Promise<string> {
  return (await exec('xcrun', ['simctl', ...args])).stdout;
}

async function findSuiteSimulator(
  name: string,
): Promise<{ udid: string; state: string } | undefined> {
  const listing = deviceListSchema.parse(JSON.parse(await simctl('list', 'devices', '--json')));
  return (listing.devices[suiteRuntime] ?? []).find(device => device.name === name);
}

async function findOrCreateSuiteSimulator(target: SimulatorTarget): Promise<string> {
  const existing = await findSuiteSimulator(target.name);
  if (existing) return existing.udid;
  return (await simctl('create', target.name, target.deviceType, suiteRuntime)).trim();
}

async function eraseSuiteSimulator(simulator: { name: string; udid: string }): Promise<void> {
  if ((await findSuiteSimulator(simulator.name))?.state !== 'Shutdown')
    await simctl('shutdown', simulator.udid);
  await simctl('erase', simulator.udid);
}

/** Keyboard features that animate while a test types (prediction and AutoFill bars), by domain. */
const quietKeyboardPreferences: Readonly<Record<string, Readonly<Record<string, boolean>>>> =
  Object.freeze({
    'com.apple.Preferences': Object.freeze({
      KeyboardAutocorrection: false,
      KeyboardPrediction: false,
      KeyboardShowPredictionBar: false,
      KeyboardCheckSpelling: false,
      KeyboardContinuousPathEnabled: false,
      DidShowContinuousPathIntroduction: true,
      KeyboardDidShowProductivityTutorial: true,
    }),
    'com.apple.WebUI': Object.freeze({ AutoFillPasswords: false }),
  });

/** WebKit's contact and card AutoFill, which the idle-stall experiment turns off on top of the quiet keyboard. */
const formAutoFillOffPreferences: Readonly<Record<string, Readonly<Record<string, boolean>>>> =
  Object.freeze({
    'com.apple.WebUI': Object.freeze({
      AutoFillFromAddressBook: false,
      AutoFillCreditCardData: false,
    }),
  });

/** The suite's quiet keyboard, or that with form AutoFill off too for the idle-stall experiment. */
export type SuiteKeyboard = 'quiet' | 'quiet-without-form-autofill';

const keyboardPreferenceSets: Readonly<
  Record<SuiteKeyboard, readonly (typeof quietKeyboardPreferences)[]>
> = Object.freeze({
  quiet: [quietKeyboardPreferences],
  'quiet-without-form-autofill': [quietKeyboardPreferences, formAutoFillOffPreferences],
});

/** Set on the booted simulator before any app opens a keyboard; an erase puts them back. */
async function quietKeyboard(udid: string, keyboard: SuiteKeyboard): Promise<void> {
  for (const preferenceSet of keyboardPreferenceSets[keyboard])
    for (const [domain, preferences] of Object.entries(preferenceSet))
      for (const [key, enabled] of Object.entries(preferences))
        await simctl('spawn', udid, 'defaults', 'write', domain, key, '-bool', String(enabled));
}

/** Measured 35–55 s after `bootstatus` returns; the bound leaves room for a loaded Mac. */
const postEraseBootScreenTimeoutMs = 180_000;

const bootScreenPollIntervalMs = 250;

/** A 393×852 pt screen at 3× is about 12 MB as a 32-bit BMP. */
const screenshotByteLimit = 64 * 1024 * 1024;

async function screenBrightness(udid: string): Promise<number> {
  const { stdout } = await exec('xcrun', ['simctl', 'io', udid, 'screenshot', '--type=bmp', '-'], {
    encoding: 'buffer',
    maxBuffer: screenshotByteLimit,
  });
  return screenshotBrightness(stdout);
}

/** Watches the screen until the erased simulator's late boot screen has come and gone, or the bound passes. */
async function waitOutPostEraseBootScreen(
  udid: string,
  signal: AbortSignal | undefined,
): Promise<PostEraseBootScreen> {
  const deadline = Date.now() + postEraseBootScreenTimeoutMs;
  let bootScreen: PostEraseBootScreen = 'awaited';
  while (bootScreen !== 'passed' && Date.now() < deadline) {
    signal?.throwIfAborted();
    bootScreen = watchPostEraseBootScreen(bootScreen, await screenBrightness(udid));
    await delay(bootScreenPollIntervalMs, undefined, { signal });
  }
  return bootScreen;
}

/** Boots the erased simulator and waits until a test may drive it; throws if it never settles. */
async function bootErasedSimulator(options: {
  simulator: { name: string; udid: string };
  keyboard: SuiteKeyboard;
  signal: AbortSignal | undefined;
}): Promise<void> {
  const { simulator, keyboard, signal } = options;
  const { name, udid } = simulator;
  await simctl('boot', udid);
  await simctl('bootstatus', udid, '-b');
  await quietKeyboard(udid, keyboard);
  const bootScreen = await waitOutPostEraseBootScreen(udid, signal);
  if (bootScreen === 'showing')
    throw new Error(
      `${name} still shows its boot screen ${String(postEraseBootScreenTimeoutMs / 1000)} s after booting`,
    );
  if (bootScreen === 'awaited')
    console.error(
      `${name}: no post-erase boot screen within ${String(postEraseBootScreenTimeoutMs / 1000)} s; continuing`,
    );
}

/**
 * Finds or creates the named simulator, erases it, boots it, quiets its keyboard and waits out the
 * boot screen an erase brings back, so no test tap lands on it. An aborted signal stops the wait.
 * A simulator that fails to settle, abort included, is erased and shut down before the error is
 * rethrown, since no caller holds it yet to release it.
 */
export async function prepareSuiteSimulator(
  target: SimulatorTarget,
  signal?: AbortSignal,
  keyboard: SuiteKeyboard = 'quiet',
): Promise<SuiteSimulator> {
  const { name } = target;
  const simulator = { name, udid: await findOrCreateSuiteSimulator(target) };
  await eraseSuiteSimulator(simulator);
  try {
    await bootErasedSimulator({ simulator, keyboard, signal });
  } catch (error) {
    try {
      await eraseSuiteSimulator(simulator);
    } catch (releaseError) {
      throw new AggregateError(
        [error, releaseError],
        `${name} failed to boot and could not be erased afterwards`,
      );
    }
    throw error;
  }
  return { ...simulator, runtime: suiteRuntime };
}

/** Erases the simulator's synthetic accounts, drafts and files and leaves it shut down. */
export async function releaseSuiteSimulator(simulator: SuiteSimulator): Promise<void> {
  await eraseSuiteSimulator(simulator);
}

/** Erases the target's simulator if it exists, for a run stopped before its own teardown could. */
export async function releaseSimulatorTarget(target: SimulatorTarget): Promise<void> {
  const existing = await findSuiteSimulator(target.name);
  if (!existing) return;
  await eraseSuiteSimulator({ name: target.name, udid: existing.udid });
}

async function uninstallIfPresent(udid: string, bundleId: string): Promise<void> {
  // simctl answers a missing app with success; any failure here is a real simulator problem.
  await simctl('uninstall', udid, bundleId);
}

/** Every test starts signed out with no drafts, outbox or keys left by the previous one. */
export async function resetAppState(simulator: SuiteSimulator): Promise<void> {
  await uninstallIfPresent(simulator.udid, appBundleId);
  await uninstallIfPresent(simulator.udid, uiTestRunnerBundleId);
  // The keychain outlives an uninstall; the outbox and draft keys live there.
  await simctl('keychain', simulator.udid, 'reset');
}

/** Installs the build whose origin was checked, so the installed app is checked before a test drives it. */
export async function installApp(simulator: SuiteSimulator, appPath: string): Promise<void> {
  await simctl('install', simulator.udid, appPath);
}

/** The app's data container, for the checks that read what the app left on the simulator. */
export async function appDataContainer(simulator: SuiteSimulator): Promise<string> {
  const container = (await simctl('get_app_container', simulator.udid, appBundleId, 'data')).trim();
  if (!container.includes(`/CoreSimulator/Devices/${simulator.udid}/`))
    throw new Error('The app container is not on the suite simulator');
  return container;
}

/** The Files app folder the document picker shows as 나의 iPhone (or iPad) › Speely Synthetic. */
export async function syntheticFileDirectory(simulator: SuiteSimulator): Promise<string> {
  const groups = await simctl(
    'get_app_container',
    simulator.udid,
    'com.apple.DocumentsApp',
    'groups',
  );
  const localStorage = groups
    .split(/\r?\n/)
    .map(line => line.split('\t'))
    .find(([groupId]) => groupId === 'group.com.apple.FileProvider.LocalStorage')?.[1];
  if (!localStorage?.includes(`/CoreSimulator/Devices/${simulator.udid}/`))
    throw new Error('The Files app storage is not on the suite simulator');
  return resolve(localStorage, 'File Provider Storage', syntheticFolderName);
}

/** The installed app bundle, whose own files say which API origin it calls. */
export async function installedAppBundle(simulator: SuiteSimulator): Promise<string> {
  const bundle = (await simctl('get_app_container', simulator.udid, appBundleId, 'app')).trim();
  if (!bundle.includes(`/CoreSimulator/Devices/${simulator.udid}/`))
    throw new Error('The installed app is not on the suite simulator');
  return bundle;
}
