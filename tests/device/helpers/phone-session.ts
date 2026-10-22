import {
  expect,
  test as base,
  type AndroidDevice,
  type Page,
  type TestInfo,
} from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { redirectApi, type ApiRedirect } from '../../../scripts/device/android/physical-device';
import { admittedDeviceAdb, type DeviceAdb } from './adb';
import { connectDevice, relaunchApp } from './app';
import { deviceRunSettings, deviceServerPort, type DeviceRunSettings } from './device-settings';
import { phoneDevice, webDevice, type Device } from './devices';
import { waitForGlobalBudget } from '../../e2e/helpers/route-budget';
import { traceIdHeader } from '../../../server/telemetry/request-telemetry';
import { attachServerRecords, runLedgerIds } from './server-records';
import { loadStatements, type StatementFile } from './statements';

/** The admitted phone for one worker: the app page it currently shows and the app errors seen since the last check. */
export type PhoneSession = {
  adb: DeviceAdb;
  settings: DeviceRunSettings;
  statements: readonly StatementFile[];
  page: () => Page;
  relaunch: () => Promise<Page>;
  takePageErrors: () => string[];
};

function watchErrors(target: Page, pageErrors: string[]): void {
  target.on('pageerror', error => pageErrors.push(String(error)));

  // Chromium reports expected HTTP failures (a signed-out 401) as console errors; only app errors count.
  target.on('console', message => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource'))
      pageErrors.push(message.text());
  });
}

async function openPhoneSession(
  adb: DeviceAdb,
  device: AndroidDevice,
  settings: DeviceRunSettings,
): Promise<PhoneSession> {
  const statements = await loadStatements(settings.statementsDirectory);
  const pageErrors: string[] = [];

  const launch = async () => {
    const launched = await relaunchApp(adb, device);
    watchErrors(launched, pageErrors);
    return launched;
  };

  let current = await launch();
  return {
    adb,
    settings,
    statements,
    page: () => current,
    relaunch: async () => {
      current = await launch();
      return current;
    },
    takePageErrors: () => pageErrors.splice(0),
  };
}

/** Screens can show card data: keep them as files under test-results, which the next run clears, never inlined in reports/. */
export async function attachPhoneScreen(
  phone: PhoneSession,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await writeFile(path, await phone.adb.screenshot());
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

/** Point the app at another server for part of a run; restore returns it to the run's server, never the live port. */
export function redirectPhoneApi(phone: PhoneSession, serverPort: number): Promise<ApiRedirect> {
  return redirectApi(phone.adb.run, {
    devicePort: phone.settings.appApiPort,
    serverPort,
    restorePort: deviceServerPort,
  });
}

type DeviceFixtures = {
  onPhone: Device;
  onWeb: Device;
  /** The trace ids of this test's web-device requests; the phone's go through native HTTP, out of Playwright's sight. */
  eachDeviceTest: { webTraceIds: Set<string> };
};

// Two thirds of the server's 180 requests a minute per IP, which the phone and the web device share as 127.0.0.1;
// the phone-and-web flows use far more than one e2e scenario's third.
const requestsPerTestBudget = 120;

/** One phone connection per worker; a worker restarted after a failure reconnects to the same signed-in app. */
export const test = base.extend<DeviceFixtures, { phone: PhoneSession }>({
  phone: [
    async ({ playwright }, provideSession, workerInfo) => {
      const settings = deviceRunSettings(workerInfo.config.metadata);
      const adb = admittedDeviceAdb(settings.adbPath);
      const device = await connectDevice(playwright._android, adb.serial);
      try {
        await provideSession(await openPhoneSession(adb, device, settings));
      } finally {
        await device.close();
      }
    },
    { scope: 'worker' },
  ],
  onPhone: async ({ phone }, provideDevice) => {
    await provideDevice(phoneDevice(phone));
  },
  // The web device opens on the suite's web origin, the Vite server in front of the same test server.
  onWeb: async ({ page, eachDeviceTest }, provideDevice) => {
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(String(error)));
    page.on('response', response => {
      const traceId = response.headers()[traceIdHeader];
      if (traceId) eachDeviceTest.webTraceIds.add(traceId);
    });
    await page.goto('/');
    await provideDevice(webDevice(page));
    expect(pageErrors, 'web device page errors').toEqual([]);
  },
  // Before each test: room in the shared request budget. After it: the server's records of the test, the phone's
  // screen on failure, and no page errors.
  eachDeviceTest: [
    async ({ phone }, provideTest, testInfo) => {
      await waitForGlobalBudget(requestsPerTestBudget);
      const webTraceIds = new Set<string>();
      const idsBefore = runLedgerIds(phone.settings.databasePath);
      const startMs = Date.now();
      await provideTest({ webTraceIds });
      await attachServerRecords(testInfo, {
        databasePath: phone.settings.databasePath,
        window: { startMs, endMs: Date.now() },
        traceIds: [...webTraceIds],
        idsBefore,
      });
      if (testInfo.status !== testInfo.expectedStatus)
        await attachPhoneScreen(phone, testInfo, 'device-screen');
      expect(phone.takePageErrors(), 'phone app page errors').toEqual([]);
    },
    { auto: true },
  ],
});
