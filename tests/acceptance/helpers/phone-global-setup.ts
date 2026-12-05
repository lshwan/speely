import {
  assertCaptureIdle,
  assertPhysicalHardware,
  physicalDeviceSerial,
} from '../../../scripts/device/android/physical-device';
import { assertInstalledAppTargets } from '../../../scripts/device/android/installed-app-origin';
import { acceptanceBuildInstructions } from '../../../scripts/build/acceptance-android-build';
import { deviceAdb, listAdbDevices } from '../../device/helpers/adb';
import { assertShellNotificationRoom } from '../../device/helpers/capture-device';
import { acceptanceUrlVariable, phoneAcceptanceOrigin } from './acceptance-target';
import { phoneAdbPath } from './phone-settings';

/** Admit the named physical phone only if its installed app is built for the deployment under test. */
export default async function phoneGlobalSetup(): Promise<void> {
  const origin = phoneAcceptanceOrigin(process.env[acceptanceUrlVariable]);
  const requestedSerial = process.env.SPEELY_PHYSICAL_SERIAL;
  // Another attached phone may be the user's own: the suite never picks one by itself.
  if (!requestedSerial)
    throw new Error('Set SPEELY_PHYSICAL_SERIAL to the serial of the test phone (adb devices)');
  const adbPath = phoneAdbPath(process.env);
  const serial = physicalDeviceSerial(await listAdbDevices(adbPath), requestedSerial);
  const adb = deviceAdb(adbPath, serial);
  await assertPhysicalHardware(adb.run);
  // The origin is built into the app, so the phone reaches the deployment over its own network: no adb reverse.
  await assertInstalledAppTargets(adb.run, origin, acceptanceBuildInstructions(origin));
  await assertCaptureIdle(adb.run);
  await assertShellNotificationRoom(adb);
}
