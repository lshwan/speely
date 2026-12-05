import { expect, type Page } from '@playwright/test';
import {
  failedCommandOutput,
  speelyPackage,
} from '../../../scripts/device/android/physical-device';
import type { CaptureSettings, FinancialCapturePlugin } from '../../../app/native/capture';
import type { DeviceAdb } from './adb';
import { stopApp } from './app';

// Synthetic card notifications come from `cmd notification post`: the real NotificationManagerService posts them
// and binds them to the app's real listener, with nothing installed on the user's phone and nothing test-only in
// any APK. Android posts them as the shell package, which no card app shares, so selecting it captures nothing real.
export const shellPackage = 'com.android.shell';

const listenerClass = `${speelyPackage}.FinancialNotificationListener`;
const listenerComponent = `${speelyPackage}/${listenerClass}`;
const shortListenerComponent = `${speelyPackage}/.FinancialNotificationListener`;
const captureConfigPath = 'shared_prefs/speely_capture_config.xml';
// The settings and the encrypted store (inbox and notification receipts), which belongs to whoever the settings name.
const captureFileNames = Object.freeze(['speely_capture_config.xml', 'speely_private_capture.xml']);
// Beside each file but without the .xml suffix, so SharedPreferences never loads it.
const backupSuffix = '.device-suite.bak';
const smsPermission = 'android.permission.RECEIVE_SMS';
const focusTimeoutMs = 10000;
const focusPollMs = 250;
// NotificationManagerService's per-package limit (MAX_PACKAGE_NOTIFICATIONS).
const shellNotificationCap = 50;
// More than one run of the capture specs posts, so a run killed before its teardown still fits.
const shellNotificationsPerRun = 10;
const shellClearTimeoutMs = 10000;

/** Whether Android's approved-listener setting names the app's listener, in either of its component spellings. */
export function isListenerApproved(enabledListenersSetting: string): boolean {
  return enabledListenersSetting
    .trim()
    .split(':')
    .some(component => component === listenerComponent || component === shortListenerComponent);
}

/** Whether `dumpsys package` reports the app's runtime SMS permission as granted. */
export function isSmsPermissionGranted(packageDump: string): boolean {
  return packageDump.includes(`${smsPermission}: granted=true`);
}

const userAnswerFlags = { USER_SET: 'user-set', USER_FIXED: 'user-fixed' } as const;

type UserAnswerFlag = (typeof userAnswerFlags)[keyof typeof userAnswerFlags];

/** The RECEIVE_SMS grant and the flags the user's past answer left ("don't ask again" is user-fixed). */
export type SmsPermissionAnswer = {
  readonly granted: boolean;
  readonly userFlags: ReadonlyArray<UserAnswerFlag>;
};

export function smsPermissionAnswerOf(packageDump: string): SmsPermissionAnswer {
  const line = packageDump
    .split('\n')
    .find(dumpLine => dumpLine.includes(`${smsPermission}: granted=`));
  const flags =
    /flags=\[([^\]]*)\]/
      .exec(line ?? '')?.[1]
      ?.split('|')
      .map(flag => flag.trim()) ?? [];
  return {
    granted: isSmsPermissionGranted(line ?? ''),
    userFlags: Object.entries(userAnswerFlags)
      .filter(([dumpName]) => flags.includes(dumpName))
      .map(([, flagName]) => flagName),
  };
}

/** One argument for the phone's shell, which re-splits the words adb joins. */
export function shellQuoted(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

export async function isNotificationAccessAllowed(adb: DeviceAdb): Promise<boolean> {
  const { stdout } = await adb.run(
    'shell',
    'settings',
    'get',
    'secure',
    'enabled_notification_listeners',
  );
  return isListenerApproved(stdout);
}

/** Approve the listener as the access screen's switch does; Android binds it soon after. */
export async function allowNotificationAccess(adb: DeviceAdb): Promise<void> {
  await adb.run('shell', 'cmd', 'notification', 'allow_listener', listenerComponent);
}

export async function disallowNotificationAccess(adb: DeviceAdb): Promise<void> {
  await adb.run('shell', 'cmd', 'notification', 'disallow_listener', listenerComponent);
}

export async function isSmsAllowed(adb: DeviceAdb): Promise<boolean> {
  return isSmsPermissionGranted(
    (await adb.run('shell', 'dumpsys', 'package', speelyPackage)).stdout,
  );
}

export async function grantSmsPermission(adb: DeviceAdb): Promise<void> {
  await adb.run('shell', 'pm', 'grant', speelyPackage, smsPermission);
}

/** Android kills the app's process when it revokes a runtime permission. */
export async function revokeSmsPermission(adb: DeviceAdb): Promise<void> {
  await adb.run('shell', 'pm', 'revoke', speelyPackage, smsPermission);
}

/** Clear the flags a past answer left, so the app's next request shows Android's dialog again. */
export async function resetSmsPermissionAnswer(adb: DeviceAdb): Promise<void> {
  await adb.run(
    'shell',
    'pm',
    'clear-permission-flags',
    speelyPackage,
    smsPermission,
    ...Object.values(userAnswerFlags),
  );
}

export async function smsPermissionAnswer(adb: DeviceAdb): Promise<SmsPermissionAnswer> {
  return smsPermissionAnswerOf(
    (await adb.run('shell', 'dumpsys', 'package', speelyPackage)).stdout,
  );
}

/** Puts back a grant and the user's answer as smsPermissionAnswer read them. Revoking kills the app. */
export async function restoreSmsPermissionAnswer(
  adb: DeviceAdb,
  answer: SmsPermissionAnswer,
): Promise<void> {
  if (answer.granted) await grantSmsPermission(adb);
  else await revokeSmsPermission(adb);
  await resetSmsPermissionAnswer(adb);
  if (answer.userFlags.length > 0)
    await adb.run(
      'shell',
      'pm',
      'set-permission-flags',
      speelyPackage,
      smsPermission,
      ...answer.userFlags,
    );
}

export type CardNotification = { tag: string; title: string; text: string };

/** Post through the system, and check Android holds it, so a missed capture is the app's and not the post's. */
export async function postCardNotification(
  adb: DeviceAdb,
  { tag, title, text }: CardNotification,
): Promise<void> {
  await adb.run(
    'shell',
    [
      'cmd',
      'notification',
      'post',
      '-t',
      shellQuoted(title),
      shellQuoted(tag),
      shellQuoted(text),
    ].join(' '),
  );
  // The dump lists the user's own notifications and can outgrow adb.run's buffer: match it on the phone.
  const { stdout } = await adb.run(
    'shell',
    `dumpsys notification | grep -cF ${shellQuoted(`|${tag}|`)} || true`,
  );
  expect(Number(stdout.trim()), `Android holds ${tag}`).toBeGreaterThan(0);
}

/** How many active notifications the shell package holds; only the count leaves the phone. */
async function shellNotificationCount(adb: DeviceAdb): Promise<number> {
  // The key list names the user's own notifications too: count it on the phone, and fail if listing fails.
  const { stdout } = await adb.run(
    'shell',
    `keys=$(cmd notification list) || exit 1; printf '%s\\n' "$keys" | grep -cF ${shellQuoted(`|${shellPackage}|`)}; exit 0`,
  );
  const count = Number(stdout.trim());
  if (stdout.trim() === '' || !Number.isInteger(count))
    throw new Error(`Cannot count the notifications ${shellPackage} holds on the phone`);
  return count;
}

/** Refuse a run that would hit Android's per-package cap, past which synthetic card posts vanish silently. */
export async function assertShellNotificationRoom(adb: DeviceAdb): Promise<void> {
  const count = await shellNotificationCount(adb);
  if (count > shellNotificationCap - shellNotificationsPerRun)
    throw new Error(
      `The phone holds ${count} ${shellPackage} notifications and Android drops new ones at ${shellNotificationCap}; clear them with \`adb -s ${adb.serial} shell am force-stop ${shellPackage}\` and run again`,
    );
}

/** Force-stopping the shell package makes Android cancel every notification it posted, the synthetic cards included. */
export async function clearShellNotifications(adb: DeviceAdb): Promise<void> {
  await adb.run('shell', 'am', 'force-stop', shellPackage);
  const deadline = Date.now() + shellClearTimeoutMs;
  while ((await shellNotificationCount(adb)) > 0) {
    if (Date.now() >= deadline)
      throw new Error(
        `${shellPackage} still holds notifications after a force-stop; clear them with \`adb -s ${adb.serial} shell pm clear ${shellPackage}\`, which also deletes its saved bug reports`,
      );
    await new Promise(resolve => setTimeout(resolve, focusPollMs));
  }
}

/** Try to hand the app an SMS the way only the telephony stack may; returns what Android answered. */
export async function sendSpoofedSmsBroadcast(adb: DeviceAdb): Promise<string> {
  try {
    const { stdout } = await adb.run(
      'shell',
      'am',
      'broadcast',
      '-a',
      'android.provider.Telephony.SMS_RECEIVED',
      '-n',
      `${speelyPackage}/.SmsCaptureReceiver`,
    );
    return stdout;
  } catch (error) {
    return failedCommandOutput(error);
  }
}

/** The window Android has focused, as `dumpsys window` names it. */
async function focusedWindow(adb: DeviceAdb): Promise<string> {
  // Samsung's window dump can outgrow adb.run's buffer: keep only the focus line on the phone.
  const { stdout } = await adb.run('shell', 'dumpsys window | grep mCurrentFocus || true');
  return stdout.trim();
}

/** Whether a window of this owner takes the focus within the time allowed. */
async function waitForFocus(adb: DeviceAdb, owner: string): Promise<boolean> {
  const deadline = Date.now() + focusTimeoutMs;
  while (Date.now() < deadline) {
    if ((await focusedWindow(adb)).includes(owner)) return true;
    await new Promise(resolve => setTimeout(resolve, focusPollMs));
  }
  return false;
}

export async function expectFocusedWindow(adb: DeviceAdb, owner: string): Promise<void> {
  expect(await waitForFocus(adb, owner), `${owner} in front`).toBe(true);
}

/** Leave a system screen the app opened, and wait for the app to be in front again. */
export async function returnToApp(adb: DeviceAdb): Promise<void> {
  await adb.run('shell', 'input', 'keyevent', 'KEYCODE_BACK');
  await expectFocusedWindow(adb, speelyPackage);
}

/** Dismiss Android's permission dialog when it shows; Back leaves the permission as it was and is not a denial. */
export async function dismissPermissionDialog(adb: DeviceAdb): Promise<void> {
  // Android skips the dialog when the permission's flags say not to ask again.
  if (await waitForFocus(adb, 'permissioncontroller')) await returnToApp(adb);
}

/** Rewrite the saved auto-read consent to an older disclosure, as an app update that changed the disclosure finds it. */
export async function saveConsentUnderOlderDisclosure(
  adb: DeviceAdb,
  olderDisclosure: string,
): Promise<void> {
  const disclosure = (value: string) => `<string name="autoReadDisclosure">${value}</string>`;
  // The running app would write its cached preferences back over the edit.
  await stopApp(adb);
  await adb.run(
    'shell',
    `run-as ${speelyPackage} sed -i ${shellQuoted(`s#${disclosure('[^<]*')}#${disclosure(olderDisclosure)}#`)} ${captureConfigPath}`,
  );
  const { stdout } = await adb.run('shell', 'run-as', speelyPackage, 'cat', captureConfigPath);
  expect(stdout).toContain(disclosure(olderDisclosure));
}

export type CaptureFilesBackup = { restore: () => Promise<void> };

function runAs(adb: DeviceAdb, ...command: string[]): Promise<{ stdout: string }> {
  return adb.run('shell', 'run-as', speelyPackage, ...command);
}

/** The app's preference file names; none before the app has saved any. */
async function sharedPreferenceFiles(adb: DeviceAdb): Promise<string[]> {
  try {
    return (await runAs(adb, 'ls', 'shared_prefs')).stdout.split(/\s+/).filter(Boolean);
  } catch (error) {
    if (failedCommandOutput(error).includes('No such file or directory')) return [];
    throw error;
  }
}

/** Copy one capture file aside; false when the app has never written it. */
async function backupCaptureFile(adb: DeviceAdb, name: string): Promise<boolean> {
  try {
    await runAs(adb, 'cp', `shared_prefs/${name}`, `shared_prefs/${name}${backupSuffix}`);
    return true;
  } catch (error) {
    if (failedCommandOutput(error).includes('No such file or directory')) return false;
    throw error;
  }
}

/** Keep the installed app's capture settings and store, so the user's own come back exactly after the test. */
export async function backupCaptureFiles(adb: DeviceAdb): Promise<CaptureFilesBackup> {
  // A killed run left the user's files only in its backup; copying the live (test) files over it would lose them.
  if ((await sharedPreferenceFiles(adb)).some(name => name.endsWith(backupSuffix)))
    throw new Error(
      `A killed capture test left its backup in the app's shared_prefs (*${backupSuffix}); move it back over the live file before running again`,
    );

  const kept: string[] = [];
  for (const name of captureFileNames) if (await backupCaptureFile(adb, name)) kept.push(name);
  return {
    restore: async () => {
      // The running app would write its cached preferences back over the restored files.
      await stopApp(adb);
      for (const name of captureFileNames)
        if (kept.includes(name))
          await runAs(adb, 'mv', `shared_prefs/${name}${backupSuffix}`, `shared_prefs/${name}`);
        else await runAs(adb, 'rm', '-f', `shared_prefs/${name}`);
    },
  };
}

/** Apply capture settings through the native plugin the settings screen calls. */
export function configureCapture(page: Page, settings: CaptureSettings): Promise<void> {
  return page.evaluate(
    // The page's window type does not know the plugin bridge Capacitor injects.
    options =>
      (
        window as unknown as {
          Capacitor: { Plugins: { FinancialCapture: FinancialCapturePlugin } };
        }
      ).Capacitor.Plugins.FinancialCapture.configure(options),
    settings,
  );
}

/** The account the phone's capture store belongs to, and how many captured messages it holds for it. */
export function captureInbox(page: Page): Promise<{ ownerId: string; pending: number }> {
  return page.evaluate(async () => {
    // The page's window type does not know the plugin bridge Capacitor injects.
    const bridge = (
      window as unknown as { Capacitor: { Plugins: { FinancialCapture: FinancialCapturePlugin } } }
    ).Capacitor.Plugins.FinancialCapture;
    const { ownerId } = await bridge.sources();
    if (!ownerId) return { ownerId, pending: 0 };
    return { ownerId, pending: (await bridge.pending({ ownerId })).records.length };
  });
}
