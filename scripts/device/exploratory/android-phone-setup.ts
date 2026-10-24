import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { appApiOrigin, defaultAppApiPort } from '../../../tests/device/helpers/device-settings';
import { assertInstalledAppTargets } from '../android/installed-app-origin';
import {
  assertCaptureIdle,
  assertPhysicalHardware,
  physicalDeviceSerial,
  redirectApi,
  restoreTarget,
  reverseTarget,
  speelyPackage,
  type ApiRedirect,
  type RunAdb,
} from '../android/physical-device';
import {
  foldStates,
  hasNotificationListener,
  isPermissionGranted,
  isSettingOn,
  reverseMappings,
  type FoldStates,
} from './android-readings';
import { packageUid } from './log-oracles';
import type { FixtureFile } from './synthetic-fixtures';

const execFileAsync = promisify(execFile);

const adbTimeoutMs = 60000;

const adbBinaryLimitBytes = 64 * 1024 * 1024;

/** adb for the one admitted phone: text commands and the binary output of screencap. */
export type SessionAdb = {
  serial: string;
  run: RunAdb;
  runBinary: (...args: string[]) => Promise<Buffer>;
  adbPath: string;
};

export function sessionAdb(adbPath: string, serial: string): SessionAdb {
  return {
    serial,
    adbPath,
    run: async (...args) =>
      execFileAsync(adbPath, ['-s', serial, ...args], { timeout: adbTimeoutMs }),
    runBinary: async (...args) =>
      (
        await execFileAsync(adbPath, ['-s', serial, ...args], {
          timeout: adbTimeoutMs,
          encoding: 'buffer',
          maxBuffer: adbBinaryLimitBytes,
        })
      ).stdout,
  };
}

const androidSettingSchema = z
  .object({ namespace: z.enum(['system', 'secure', 'global']), key: z.string().regex(/^\w+$/) })
  .strict();

export type AndroidSetting = z.infer<typeof androidSettingSchema>;

// A component name or list of them: anything else could not be passed back to `settings put` safely.
const restorableSettingValue = /^[\w./:-]+$/;

const foldStatesSchema: z.ZodType<FoldStates> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('foldable'), foldedId: z.number(), unfoldedId: z.number() }).strict(),
  z.object({ type: z.literal('unsupported') }).strict(),
]);

/** What the session reads from the phone once, to act on it and to put it back afterwards; saved for recovery too. */
export const phoneFactsSchema = z
  .object({
    model: z.string(),
    speelyUid: z.number().int(),
    fold: foldStatesSchema,
    airplaneWasOn: z.boolean(),
    /** Turned off for the offline first launch and back on after. */
    wifiWasOn: z.boolean(),
    mobileDataWasOn: z.boolean(),
    autoRotateWasOn: z.boolean(),
    userRotation: z.string(),
    smsPermissionWasGranted: z.boolean(),
    doNotDisturbWasOff: z.boolean(),
    /** Edge panel switches that were on; the session turns them off and back on. */
    edgePanelsOn: z.array(androidSettingSchema).readonly(),
    /** Autofill and credential services that were set; the session clears them and sets them back. */
    ownerDataServices: z
      .array(
        z
          .object({
            key: z.string().regex(/^\w+$/),
            value: z.string().regex(restorableSettingValue),
          })
          .strict(),
      )
      .readonly(),
  })
  .strict();

export type PhoneFacts = z.infer<typeof phoneFactsSchema>;

/**
 * Services that put the owner's saved data into another app's fields: autofill (Google, Samsung Pass) and the
 * credential manager's providers. A tap on their suggestion would type the owner's email into Speely.
 */
const ownerDataServiceKeys: ReadonlyArray<string> = Object.freeze([
  'autofill_service',
  'credential_service',
  'credential_service_primary',
]);

function isUnset(settingValue: string): boolean {
  return settingValue === '' || settingValue === 'null';
}

/** The owner-data services set on the phone; refuses a value it could not put back exactly. */
export async function readOwnerDataServices(
  adb: SessionAdb,
): Promise<Array<{ key: string; value: string }>> {
  const services: Array<{ key: string; value: string }> = [];
  for (const key of ownerDataServiceKeys) {
    const value = await shellText(adb, 'settings', 'get', 'secure', key);
    if (isUnset(value)) continue;
    if (!restorableSettingValue.test(value))
      throw new Error(
        `The phone's ${key} setting cannot be restored exactly; clear it by hand before a session`,
      );
    services.push({ key, value });
  }
  return services;
}

// Samsung's edge panel switch, read in each namespace One UI versions have used; phones without it are left alone.
const edgePanelSettings: ReadonlyArray<AndroidSetting> = Object.freeze([
  { namespace: 'secure', key: 'edge_enable' },
  { namespace: 'system', key: 'edge_enable' },
]);

const smsPermission = 'android.permission.RECEIVE_SMS';

/**
 * For the session: no SMS permission (so capture cannot receive the owner's card messages even if switched on),
 * Do Not Disturb (so real notifications stay out of screenshots and recordings) and no edge panels (which show
 * the owner's apps, contacts and clipboard).
 */
export async function isolatePhone(adb: SessionAdb, facts: PhoneFacts): Promise<void> {
  if (facts.smsPermissionWasGranted)
    await adb.run('shell', 'pm', 'revoke', speelyPackage, smsPermission);
  await adb.run('shell', 'cmd', 'notification', 'set_dnd', 'on');
  for (const setting of facts.edgePanelsOn)
    await adb.run('shell', 'settings', 'put', setting.namespace, setting.key, '0');
  for (const service of facts.ownerDataServices) {
    await adb.run('shell', 'settings', 'delete', 'secure', service.key);
    if (!isUnset(await shellText(adb, 'settings', 'get', 'secure', service.key)))
      throw new Error(`Could not turn off ${service.key} for the session`);
  }
}

export async function stopSpeely(adb: SessionAdb): Promise<void> {
  await adb.run('shell', 'am', 'force-stop', speelyPackage);
}

/** Teardown's check that the session left capture off: Speely stopped first, so nothing is mid-write. */
async function assertCaptureLeftOff(adb: SessionAdb): Promise<void> {
  await stopSpeely(adb);
  await assertCaptureIdle(adb.run);
}

/** Where the fixtures go on the phone; the file picker shows it as Download › speely-test-files. */
export const phoneFixtureDirectory = '/sdcard/Download/speely-test-files';

export const phoneFixtureLabel = 'Download › speely-test-files';

/** Where a screenshot waits on the phone between capture and transfer; removed after each one and at teardown. */
export const phoneScreenshotPath = '/data/local/tmp/speely-session-shot.png';

async function shellText(adb: SessionAdb, ...args: string[]): Promise<string> {
  return (await adb.run('shell', ...args)).stdout.trim();
}

/**
 * How the installed app reaches the session's server: the device suite's build, whose loopback port adb reverse
 * maps to a server on this Mac, or a build with a deployment's origin built in, reached over the phone's own network.
 */
export type PhoneRoute =
  | { type: 'adb-reverse'; serverPort: number }
  | { type: 'built-in-origin'; origin: string; buildInstructions: string };

/** Admit the phone as the device suite does: one physical phone, a build that sends to the session's server, capture off. */
export async function admitPhone({
  adbPath,
  requestedSerial,
  route,
}: {
  adbPath: string;
  requestedSerial: string | undefined;
  route: PhoneRoute;
}): Promise<SessionAdb> {
  const devices = (await execFileAsync(adbPath, ['devices'], { timeout: adbTimeoutMs })).stdout;
  const adb = sessionAdb(adbPath, physicalDeviceSerial(devices, requestedSerial));
  await assertPhysicalHardware(adb.run);
  // A build with another origin built in ignores adb reverse: it would send the session to that server.
  if (route.type === 'adb-reverse')
    await assertInstalledAppTargets(adb.run, appApiOrigin(defaultAppApiPort));
  else await assertInstalledAppTargets(adb.run, route.origin, route.buildInstructions);
  // Capture on would read the owner's real card messages into the session.
  await assertCaptureIdle(adb.run);
  const listeners = await shellText(
    adb,
    'settings',
    'get',
    'secure',
    'enabled_notification_listeners',
  );
  if (hasNotificationListener(listeners, speelyPackage))
    throw new Error(
      `${speelyPackage} has notification access on ${adb.serial}; turn it off in system settings before a session, or capture could read real card notifications`,
    );
  return adb;
}

// `wifi_on`: 0 off, 1 on, 2 on despite airplane mode, 3 off only because airplane mode is on.
const wifiOnValues: ReadonlySet<string> = new Set(['1', '2']);

const wifiOffValues: ReadonlySet<string> = new Set(['0', '3']);

/** Whether Wi-Fi is on; refuses a value it cannot place, since the offline launch relies on the answer. */
function isWifiOn(wifiOnSetting: string): boolean {
  const setting = wifiOnSetting.trim();
  if (wifiOnValues.has(setting)) return true;
  if (wifiOffValues.has(setting)) return false;
  throw new Error(
    `The phone's wifi_on setting reads ${JSON.stringify(setting)}, not a known state`,
  );
}

/**
 * Whether mobile data is on; refuses anything but 0 or 1. A phone that keeps it per SIM reads `null` here
 * while data is on, and the offline launch would turn it off for good.
 */
function isMobileDataOn(mobileDataSetting: string): boolean {
  const setting = mobileDataSetting.trim();
  if (setting === '1') return true;
  if (setting === '0') return false;
  throw new Error(
    `The phone's mobile_data setting reads ${JSON.stringify(setting)}, not a known state; this phone cannot run a session`,
  );
}

export async function readPhoneFacts(adb: SessionAdb): Promise<PhoneFacts> {
  const speelyUid = packageUid(
    await shellText(adb, 'cmd', 'package', 'list', 'packages', '-U', speelyPackage),
    speelyPackage,
  );
  if (speelyUid === undefined)
    throw new Error(`${speelyPackage} is not installed on ${adb.serial}`);
  const printStates = await adb.run('shell', 'cmd', 'device_state', 'print-states').then(
    result => result.stdout,
    // Phones without the device-state service cannot fold; the action reports that.
    () => '',
  );
  return {
    model: await shellText(adb, 'getprop', 'ro.product.model'),
    speelyUid,
    fold: foldStates(printStates),
    airplaneWasOn: isSettingOn(
      await shellText(adb, 'settings', 'get', 'global', 'airplane_mode_on'),
    ),
    wifiWasOn: isWifiOn(await shellText(adb, 'settings', 'get', 'global', 'wifi_on')),
    mobileDataWasOn: isMobileDataOn(
      await shellText(adb, 'settings', 'get', 'global', 'mobile_data'),
    ),
    autoRotateWasOn: isSettingOn(
      await shellText(adb, 'settings', 'get', 'system', 'accelerometer_rotation'),
    ),
    userRotation: await shellText(adb, 'settings', 'get', 'system', 'user_rotation'),
    smsPermissionWasGranted: isPermissionGranted(
      await shellText(adb, 'dumpsys', 'package', speelyPackage),
      smsPermission,
    ),
    doNotDisturbWasOff: !isSettingOn(await shellText(adb, 'settings', 'get', 'global', 'zen_mode')),
    edgePanelsOn: await settingsSetTo(adb, edgePanelSettings, '1'),
    ownerDataServices: await readOwnerDataServices(adb),
  };
}

/**
 * The host target the app's port pointed at before the session, as the session's own restore computes it: a
 * killed session's leftover mapping to the session port means the live port.
 */
export async function readReverseTargetBefore(
  adb: SessionAdb,
  serverPort: number,
): Promise<string | undefined> {
  return restoreTarget({
    existing: reverseTarget((await adb.run('reverse', '--list')).stdout, defaultAppApiPort),
    devicePort: defaultAppApiPort,
    leftoverPorts: [serverPort],
  });
}

/** Puts the app's port back on the target it had before the session, or removes the mapping it did not have. */
export async function restoreReverseMapping(
  adb: SessionAdb,
  targetBefore: string | undefined,
): Promise<void> {
  if (targetBefore !== undefined) {
    await adb.run('reverse', `tcp:${defaultAppApiPort}`, targetBefore);
    return;
  }
  // adb refuses to remove a mapping that is already gone (airplane mode, a replug, an earlier restore).
  const current = reverseTarget((await adb.run('reverse', '--list')).stdout, defaultAppApiPort);
  if (current !== undefined) await adb.run('reverse', '--remove', `tcp:${defaultAppApiPort}`);
}

async function settingsSetTo(
  adb: SessionAdb,
  settings: ReadonlyArray<AndroidSetting>,
  expected: string,
): Promise<AndroidSetting[]> {
  const matching: AndroidSetting[] = [];
  for (const setting of settings)
    if ((await shellText(adb, 'settings', 'get', setting.namespace, setting.key)) === expected)
      matching.push(setting);
  return matching;
}

/** Point the app's built-in API port at the session server, and refuse when any other mapping remains. */
export async function pointPhoneAtServer(
  adb: SessionAdb,
  serverPort: number,
): Promise<ApiRedirect> {
  const redirect = await redirectApi(adb.run, {
    devicePort: defaultAppApiPort,
    serverPort,
    leftoverPorts: [serverPort],
  });
  const mappings = reverseMappings((await adb.run('reverse', '--list')).stdout);
  const expected = { device: `tcp:${defaultAppApiPort}`, host: `tcp:${serverPort}` };
  const others = mappings.filter(
    mapping => mapping.device !== expected.device || mapping.host !== expected.host,
  );
  if (others.length > 0 || mappings.length !== 1) {
    await redirect.restore();
    throw new Error(
      `adb reverse must map only ${expected.device} → ${expected.host}; also found ${others.map(mapping => `${mapping.device} → ${mapping.host}`).join(', ') || 'nothing'}`,
    );
  }
  return redirect;
}

export async function launchSpeely(adb: SessionAdb): Promise<void> {
  await adb.run('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP');
  await adb.run(
    'shell',
    'monkey',
    '-p',
    speelyPackage,
    '-c',
    'android.intent.category.LAUNCHER',
    '1',
  );
}

const firstLaunchSettleMs = 8000;

function pause(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

async function restoreRadios(adb: SessionAdb, facts: PhoneFacts): Promise<void> {
  if (facts.wifiWasOn) await adb.run('shell', 'svc', 'wifi', 'enable');
  if (facts.mobileDataWasOn) await adb.run('shell', 'svc', 'data', 'enable');
}

/**
 * The first launch after a production build runs that build's cached web code once, before the new build's worker
 * clears it; with Wi-Fi and mobile data off it cannot reach production. Done on every session: which build was
 * installed before cannot be read back.
 */
export async function offlineFirstLaunch(adb: SessionAdb, facts: PhoneFacts): Promise<void> {
  // Wi-Fi already off is left alone: turning it off under airplane mode would forget it was remembered on.
  if (facts.wifiWasOn) await adb.run('shell', 'svc', 'wifi', 'disable');
  await adb.run('shell', 'svc', 'data', 'disable');
  try {
    await launchSpeely(adb);
    await pause(firstLaunchSettleMs);
    await adb.run('shell', 'am', 'force-stop', speelyPackage);
    await launchSpeely(adb);
    await pause(firstLaunchSettleMs);
    await adb.run('shell', 'am', 'force-stop', speelyPackage);
  } finally {
    await restoreRadios(adb, facts);
  }
}

export async function pushFixtures(
  adb: SessionAdb,
  fixturesDirectory: string,
  fixtures: ReadonlyArray<FixtureFile>,
): Promise<void> {
  await adb.run('shell', 'mkdir', '-p', phoneFixtureDirectory);
  for (const fixture of fixtures)
    await adb.run(
      'push',
      join(fixturesDirectory, fixture.name),
      `${phoneFixtureDirectory}/${fixture.name}`,
    );
}

/** Removes the pushed fixtures and any screenshot left between capture and transfer. */
export async function removeSessionFiles(adb: SessionAdb): Promise<void> {
  await adb.run('shell', 'rm', '-rf', phoneFixtureDirectory, phoneScreenshotPath);
}

/**
 * Put back what the session changes on the phone: Do Not Disturb, edge panels, the autofill and credential
 * services, airplane mode, Wi-Fi and mobile data, rotation and fold state.
 */
export async function restorePhoneSettings(adb: SessionAdb, facts: PhoneFacts): Promise<void> {
  if (facts.doNotDisturbWasOff) await adb.run('shell', 'cmd', 'notification', 'set_dnd', 'off');
  for (const setting of facts.edgePanelsOn)
    await adb.run('shell', 'settings', 'put', setting.namespace, setting.key, '1');
  for (const service of facts.ownerDataServices)
    await adb.run('shell', 'settings', 'put', 'secure', service.key, service.value);
  await adb.run(
    'shell',
    'cmd',
    'connectivity',
    'airplane-mode',
    facts.airplaneWasOn ? 'enable' : 'disable',
  );
  await restoreRadios(adb, facts);
  await adb.run(
    'shell',
    'settings',
    'put',
    'system',
    'accelerometer_rotation',
    facts.autoRotateWasOn ? '1' : '0',
  );
  if (/^\d$/.test(facts.userRotation))
    await adb.run('shell', 'settings', 'put', 'system', 'user_rotation', facts.userRotation);
  if (facts.fold.type === 'foldable')
    await adb.run('shell', 'cmd', 'device_state', 'state', 'reset');
}

/** Gives the SMS grant back only once capture is shown off; otherwise it stays revoked and the check's failure says why. */
export async function restoreSmsGrant(adb: SessionAdb, facts: PhoneFacts): Promise<void> {
  await assertCaptureLeftOff(adb);
  if (facts.smsPermissionWasGranted)
    await adb.run('shell', 'pm', 'grant', speelyPackage, smsPermission);
}
