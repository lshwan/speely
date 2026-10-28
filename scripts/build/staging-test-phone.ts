import { assertInstalledAppTargets } from '../device/android/installed-app-origin';
import {
  assertPhysicalHardware,
  physicalDeviceSerial,
  speelyPackage,
} from '../device/android/physical-device';
import { deviceAdb, listAdbDevices, type DeviceAdb } from '../../tests/device/helpers/adb';
import {
  acceptanceUrlVariable,
  phoneAcceptanceOrigin,
} from '../../tests/acceptance/helpers/acceptance-target';
import { phoneAdbPath } from '../../tests/acceptance/helpers/phone-settings';

export type StagingTestPhone = {
  readonly adbPath: string;
  readonly adb: DeviceAdb;
  readonly origin: string;
  readonly hasSpeelyApp: boolean;
};

/**
 * The test phone SPEELY_PHYSICAL_SERIAL names, refused when its Speely app is built for anything but the
 * deployment under test (the user's own beta, say), before any step replaces that app or its data.
 */
export async function admitStagingTestPhone(
  environment: NodeJS.ProcessEnv,
  refusal: (origin: string) => string,
): Promise<StagingTestPhone> {
  const origin = phoneAcceptanceOrigin(environment[acceptanceUrlVariable]);
  const requestedSerial = environment.SPEELY_PHYSICAL_SERIAL;
  if (!requestedSerial) throw new Error('SPEELY_PHYSICAL_SERIAL names no test phone');
  const adbPath = phoneAdbPath(environment);
  const adb = deviceAdb(
    adbPath,
    physicalDeviceSerial(await listAdbDevices(adbPath), requestedSerial),
  );
  await assertPhysicalHardware(adb.run);
  const installedPackages = (await adb.run('shell', 'pm', 'list', 'packages', speelyPackage))
    .stdout;
  const hasSpeelyApp = installedPackages.split(/\r?\n/).includes(`package:${speelyPackage}`);
  if (hasSpeelyApp) await assertInstalledAppTargets(adb.run, origin, refusal(origin));
  return { adbPath, adb, origin, hasSpeelyApp };
}
