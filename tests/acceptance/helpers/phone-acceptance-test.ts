import type { AndroidDevice, AndroidSelector, Page, TestInfo } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { ensureSignedOut } from '../../device/helpers/account-screens';
import { admittedDeviceAdb, type DeviceAdb } from '../../device/helpers/adb';
import { connectDevice, relaunchApp, tap } from '../../device/helpers/app';
import type { Device } from '../../device/helpers/devices';
import { expect, test as acceptanceTest } from './acceptance-test';
import {
  attachRateLimitedCounts,
  unexpectedAppErrors,
  watchAppErrors,
  type AppError,
} from './browser-guards';
import { describePermissionDialog } from './permission-dialog-dump';
import { phoneNetwork, type PhoneNetwork } from './phone-network';
import { phoneAdbPath } from './phone-settings';
import { phoneModelAnnotation } from '../../../scripts/device/run-log-records';

/** The admitted phone for one worker: the app page it shows and the app errors seen since the last check. */
export type AcceptancePhone = {
  adb: DeviceAdb;
  /** As its load-balancer requests name it in their user agent. */
  model: string;
  network: PhoneNetwork;
  /** Press a button of Android's own UI the app's page cannot reach, found by the first selector that matches. */
  pressSystemButton: (alternatives: readonly AndroidSelector[]) => Promise<void>;
  page: () => Page;
  relaunch: () => Promise<Page>;
  takeAppErrors: () => AppError[];
};

const systemButtonWaitMs = 10_000;

/** Attach what uiautomator sees of Android's permission dialog, so a missed button shows its real labels. */
async function attachPermissionDialogDump(adb: DeviceAdb): Promise<void> {
  const description = await adb.run('exec-out', 'uiautomator', 'dump', '/dev/tty').then(
    ({ stdout }) => describePermissionDialog(stdout),
    (error: unknown) =>
      `uiautomator dump failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  await acceptanceTest
    .info()
    .attach('permission-dialog-dump', { body: description, contentType: 'text/plain' });
}

async function pressFirstSystemButton(
  { device, adb }: { device: AndroidDevice; adb: DeviceAdb },
  alternatives: readonly AndroidSelector[],
): Promise<void> {
  for (const selector of alternatives) {
    const shown = await device.wait(selector, { timeout: systemButtonWaitMs }).then(
      () => true,
      () => false,
    );
    if (shown) return device.tap(selector);
  }
  const tried = alternatives.map(selector =>
    Object.entries(selector)
      .map(
        ([key, value]) =>
          `${key}=${value instanceof RegExp ? String(value) : JSON.stringify(value)}`,
      )
      .join(' '),
  );
  await attachPermissionDialogDump(adb);
  throw new Error(`No system button matched any of: ${tried.join('; ')}`);
}

async function openAcceptancePhone(
  adb: DeviceAdb,
  { device, origin }: { device: AndroidDevice; origin: string },
): Promise<AcceptancePhone> {
  const appErrors: AppError[] = [];
  const launch = async (): Promise<Page> => {
    const launched = await relaunchApp(adb, device);
    // The app's API calls go through native HTTP, out of the page's sight; its own loads and logs do not.
    watchAppErrors(launched, { origin, appErrors });
    return launched;
  };
  let current = await launch();
  const model = (await adb.run('shell', 'getprop', 'ro.product.model')).stdout.trim();
  return {
    adb,
    model,
    network: phoneNetwork(adb),
    pressSystemButton: alternatives => pressFirstSystemButton({ device, adb }, alternatives),
    page: () => current,
    relaunch: async () => {
      current = await launch();
      return current;
    },
    takeAppErrors: () => appErrors.splice(0),
  };
}

function phoneScreen(phone: AcceptancePhone): Device {
  return {
    name: 'phone',
    page: () => phone.page(),
    press: target => tap(phone.adb, target),
    restart: async () => {
      await phone.relaunch();
    },
  };
}

/** Screens show synthetic data only, but stay files under test-results like every other attachment. */
export async function attachPhoneScreen(
  phone: AcceptancePhone,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await writeFile(path, await phone.adb.screenshot());
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

type PhoneFixtures = { onPhone: Device };
type PhoneWorkerFixtures = { phone: AcceptancePhone };

/** The acceptance fixtures plus the installed app on the phone global setup admitted. */
export const test = acceptanceTest.extend<PhoneFixtures, PhoneWorkerFixtures>({
  phone: [
    async ({ playwright, target }, providePhone) => {
      const adb = admittedDeviceAdb(phoneAdbPath(process.env));
      const device = await connectDevice(playwright._android, adb.serial);
      try {
        const phone = await openAcceptancePhone(adb, { device, origin: target.origin });
        await providePhone(phone);
        await phone.network.restore();
        // The cases' accounts are gone by now; the app is left on the sign-in screen, holding no session.
        await phone.relaunch();
        await ensureSignedOut(phoneScreen(phone));
      } finally {
        await device.close();
      }
    },
    { scope: 'worker' },
  ],
  // Each case signs up from whatever screen the last one left; its accounts are deleted after it.
  onPhone: async ({ phone }, provideDevice, testInfo) => {
    testInfo.annotations.push({ type: phoneModelAnnotation, description: phone.model });
    const device = phoneScreen(phone);
    await provideDevice(device);
    if (testInfo.status !== testInfo.expectedStatus)
      await attachPhoneScreen(phone, testInfo, 'phone-screen');
    // A case cut off by its timeout or Ctrl-C skips its own clean-up; the phone must not stay offline.
    await phone.network.restore();
    const appErrors = phone.takeAppErrors();
    await attachRateLimitedCounts(testInfo, { name: 'phone-rate-limited', appErrors });
    expect(unexpectedAppErrors(appErrors, testInfo.annotations), 'phone app errors').toEqual([]);
  },
});

export { expect };
