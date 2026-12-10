import { readdir, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { _android, type FullConfig } from '@playwright/test';
import {
  assertCaptureIdle,
  assertPhysicalHardware,
  physicalDeviceSerial,
  redirectApi,
} from '../../../scripts/device/android/physical-device';
import { assertInstalledAppTargets } from '../../../scripts/device/android/installed-app-origin';
import { deviceAdb, listAdbDevices, type DeviceAdb } from './adb';
import { connectDevice, relaunchApp, tap } from './app';
import { ensureSignedOut, printOutsideTest } from './account-screens';
import type { Device } from './devices';
import { assertShellNotificationRoom } from './capture-device';
import {
  appApiOrigin,
  deviceRunId,
  deviceRunSettings,
  deviceServerPort,
  deviceSuitePorts,
  runLedgerPaths,
} from './device-settings';
import {
  forgetRunErasureKeys,
  restoreErasureKeys,
  type RunErasureRegistrations,
} from './phone-erasure-keys';
import { erasureRegistrations } from './test-ledger';

/** Erase the device-e2e files whose run id `keep` accepts; ledgers can hold real statement rows. */
async function eraseRunFiles(directory: string, keep: (runId: string) => boolean): Promise<void> {
  for (const name of await readdir(directory)) {
    const runId = deviceRunId(name);
    if (runId !== undefined && !keep(runId)) await rm(join(directory, name), { force: true });
  }
}

/** Relaunch the installed app and hand it to `work` as the phone device; only while the redirect is in place. */
async function withPhoneApp(adb: DeviceAdb, work: (phone: Device) => Promise<void>): Promise<void> {
  const androidDevice = await connectDevice(_android, adb.serial);
  try {
    let page = await relaunchApp(adb, androidDevice);
    await work({
      name: 'phone',
      page: () => page,
      press: (target, options) => tap(adb, target, options),
      restart: async () => {
        page = await relaunchApp(adb, androidDevice);
      },
    });
  } finally {
    await androidDevice.close();
  }
}

function runErasureRegistrations(databasePath: string): RunErasureRegistrations {
  const ledgers = runLedgerPaths(databasePath).map(erasureRegistrations);
  return {
    accountIds: new Set(ledgers.flatMap(ledger => ledger.accountIds)),
    tokenHashes: new Set(ledgers.flatMap(ledger => ledger.tokenHashes)),
  };
}

/** Leave no saved erasure key for the run's accounts, whose server is gone once the run ends. */
async function forgetRunAccounts(phone: Device, databasePath: string): Promise<void> {
  // Signed in, the app saves a fresh key for its account at the next tick.
  await ensureSignedOut(phone, printOutsideTest);
  // A deletion case whose fixture teardown failed left keys aside, the owner's and the run's alike.
  await restoreErasureKeys(phone.page());
  await forgetRunErasureKeys(phone.page(), runErasureRegistrations(databasePath));
}

/** Admit one physical phone and point its app at the test server; teardown forgets the run's accounts on the phone, restores the mapping and erases the run's files. */
export default async function globalSetup(config: FullConfig): Promise<() => Promise<void>> {
  const settings = deviceRunSettings(config.metadata);
  const directory = dirname(settings.databasePath);
  const currentRunId = deviceRunId(basename(settings.databasePath));
  // A run killed before teardown leaves its files behind; clear every other run's.
  await eraseRunFiles(directory, runId => runId === currentRunId);

  const serial = physicalDeviceSerial(
    await listAdbDevices(settings.adbPath),
    process.env.SPEELY_PHYSICAL_SERIAL,
  );
  const adb = deviceAdb(settings.adbPath, serial);
  await assertPhysicalHardware(adb.run);
  // A build with another origin built in ignores adb reverse: it would run the whole suite against that server.
  await assertInstalledAppTargets(adb.run, appApiOrigin(settings.appApiPort));
  await assertCaptureIdle(adb.run);
  await assertShellNotificationRoom(adb);

  const redirect = await redirectApi(adb.run, {
    devicePort: settings.appApiPort,
    serverPort: deviceServerPort,
    leftoverPorts: deviceSuitePorts,
  });
  try {
    // After the redirect: the relaunched app must not reach the live beta server.
    // A run killed inside an account-deletion case left the phone's saved erasure keys set aside.
    await withPhoneApp(adb, phone => restoreErasureKeys(phone.page()));
  } catch (error) {
    await redirect.restore();
    throw error;
  }
  process.env.SPEELY_PHYSICAL_SERIAL = serial;
  return async () => {
    try {
      // Before the redirect goes: the relaunched app must not reach the live beta server.
      await withPhoneApp(adb, phone => forgetRunAccounts(phone, settings.databasePath));
    } finally {
      try {
        await redirect.restore();
      } finally {
        await eraseRunFiles(directory, runId => runId !== currentRunId);
      }
    }
  };
}
