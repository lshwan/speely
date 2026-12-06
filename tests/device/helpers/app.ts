import {
  expect,
  type Android,
  type AndroidDevice,
  type Locator,
  type Page,
} from '@playwright/test';
import { androidCurrentPage } from '../../../scripts/device/android/android-current-page';
import { speelyPackage } from '../../../scripts/device/android/physical-device';
import type { DeviceAdb } from './adb';

/** WebView access over adb only: no Playwright driver apps are installed on the user's phone. */
export async function connectDevice(android: Android, serial: string): Promise<AndroidDevice> {
  const device = (await android.devices({ omitDriverInstall: true })).find(
    candidate => candidate.serial() === serial,
  );
  if (!device) throw new Error(`Playwright cannot reach ${serial}`);
  return device;
}

const backgroundBeforeStopMs = 1000;

export async function stopApp(adb: DeviceAdb): Promise<void> {
  // A force-stop in the foreground right after sign-in can lose the WebView's unflushed session cookie; leave the app first, as a user would.
  await adb.run('shell', 'input', 'keyevent', 'KEYCODE_HOME');
  await new Promise(resolve => setTimeout(resolve, backgroundBeforeStopMs));
  await adb.run('shell', 'am', 'force-stop', speelyPackage);
}

export async function relaunchApp(adb: DeviceAdb, device: AndroidDevice): Promise<Page> {
  await stopApp(adb);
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
  return androidCurrentPage(device, () => adb.run('shell', 'pidof', speelyPackage));
}

function isKeyboardShown(adb: DeviceAdb): boolean {
  return /\bmInputShown=true\b/.test(adb.runSync('shell', 'dumpsys', 'input_method'));
}

/** A press that gives up sooner than the configured action timeout. */
export type PressOptions = { timeoutMs: number };

/** The on-screen keyboard covers the lower half of the WebView and swallows clicks aimed beneath it. */
export async function tap(adb: DeviceAdb, target: Locator, options?: PressOptions): Promise<void> {
  if (isKeyboardShown(adb)) {
    // Samsung Keyboard ignores a Back key event here; blurring the focused field closes it.
    await target.page().evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await expect.poll(() => isKeyboardShown(adb), { timeout: 10000 }).toBe(false);
  }
  await target.click({ timeout: options?.timeoutMs });
}
