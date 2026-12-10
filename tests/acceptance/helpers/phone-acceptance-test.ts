import type { AndroidDevice, Page, TestInfo } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { ensureSignedOut, type HelperStep } from '../../device/helpers/account-screens';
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
import {
  describePermissionDialog,
  describeSystemButton,
  failedUiDumpOutput,
  findSystemButton,
  type SystemButton,
} from './system-buttons';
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
  pressSystemButton: (alternatives: readonly SystemButton[]) => Promise<void>;
  page: () => Page;
  relaunch: () => Promise<Page>;
  takeAppErrors: () => AppError[];
};

const systemButtonWaitMs = 10_000;
const systemButtonPollMs = 500;

/** The screen as uiautomator reads it, or its error text: the phone runs no Playwright driver to ask instead. */
async function readUiDump(adb: DeviceAdb): Promise<string> {
  return adb
    .run('exec-out', 'uiautomator', 'dump', '/dev/tty')
    .then(({ stdout }) => stdout, failedUiDumpOutput);
}

/** Tap the first alternative the screen shows, polling uiautomator; on none, attach what it last saw. */
async function pressFirstSystemButton(
  adb: DeviceAdb,
  alternatives: readonly SystemButton[],
): Promise<void> {
  const deadline = Date.now() + systemButtonWaitMs;
  for (;;) {
    const dump = await readUiDump(adb);
    const search = findSystemButton(dump, alternatives);
    if (search.type === 'found') {
      await adb.run('shell', 'input', 'tap', String(search.x), String(search.y));
      return;
    }
    if (Date.now() >= deadline) {
      await acceptanceTest.info().attach('permission-dialog-dump', {
        body: describePermissionDialog(dump),
        contentType: 'text/plain',
      });
      const tried = alternatives.map(describeSystemButton).join('; ');
      throw new Error(`No system button matched any of: ${tried}`);
    }
    await new Promise(resolve => setTimeout(resolve, systemButtonPollMs));
  }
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
    pressSystemButton: alternatives => pressFirstSystemButton(adb, alternatives),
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
    press: (target, options) => tap(phone.adb, target, options),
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

/** A worker fixture runs outside any test, so its steps go to the worker's output, which the reporter prints. */
function printWorkerStep({ type, description }: HelperStep): void {
  console.warn(`phone worker: ${type}: ${description}`);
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
        await ensureSignedOut(phoneScreen(phone), printWorkerStep);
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
