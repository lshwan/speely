import { readdir, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { FullConfig } from '@playwright/test';
import {
  assertCaptureIdle,
  assertPhysicalHardware,
  physicalDeviceSerial,
  redirectApi,
} from '../../../scripts/device/android/physical-device';
import { assertInstalledAppTargets } from '../../../scripts/device/android/installed-app-origin';
import { deviceAdb, listAdbDevices } from './adb';
import { assertShellNotificationRoom } from './capture-device';
import {
  appApiOrigin,
  deviceRunId,
  deviceRunSettings,
  deviceServerPort,
  deviceSuitePorts,
} from './device-settings';

/** Erase the device-e2e files whose run id `keep` accepts; ledgers can hold real statement rows. */
async function eraseRunFiles(directory: string, keep: (runId: string) => boolean): Promise<void> {
  for (const name of await readdir(directory)) {
    const runId = deviceRunId(name);
    if (runId !== undefined && !keep(runId)) await rm(join(directory, name), { force: true });
  }
}

/** Admit one physical phone and point its app at the test server; teardown restores the mapping and erases the run's files. */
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
  process.env.SPEELY_PHYSICAL_SERIAL = serial;
  return async () => {
    try {
      await redirect.restore();
    } finally {
      await eraseRunFiles(directory, runId => runId !== currentRunId);
    }
  };
}
