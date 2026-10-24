import { spawnSync } from 'node:child_process';
import { assertInstalledAppTargets } from '../device/android/installed-app-origin';
import {
  assertPhysicalHardware,
  physicalDeviceSerial,
  speelyPackage,
} from '../device/android/physical-device';
import { deviceAdb, listAdbDevices } from '../../tests/device/helpers/adb';
import {
  acceptanceUrlVariable,
  phoneAcceptanceOrigin,
} from '../../tests/acceptance/helpers/acceptance-target';
import { phoneAdbPath } from '../../tests/acceptance/helpers/phone-settings';

// Replaces the test phone's Speely app with the previous release's build for the staging upgrade rehearsal.
// Uninstalling erases the app's on-device data, so an installed app built for anything but the deployment
// under test (the user's own beta, say) is refused before anything is removed.

const origin = phoneAcceptanceOrigin(process.env[acceptanceUrlVariable]);
const apkPath = process.argv[2];
if (!apkPath) throw new Error('Name the previous release APK to install');
const requestedSerial = process.env.SPEELY_PHYSICAL_SERIAL;
if (!requestedSerial) throw new Error('SPEELY_PHYSICAL_SERIAL names no test phone');

const adbPath = phoneAdbPath(process.env);
const adb = deviceAdb(
  adbPath,
  physicalDeviceSerial(await listAdbDevices(adbPath), requestedSerial),
);
await assertPhysicalHardware(adb.run);

const installedPackages = (await adb.run('shell', 'pm', 'list', 'packages', speelyPackage)).stdout;
const isInstalled = installedPackages.split(/\r?\n/).includes(`package:${speelyPackage}`);

if (isInstalled) {
  await assertInstalledAppTargets(
    adb.run,
    origin,
    `The upgrade rehearsal replaces only a Speely app built for ${origin}, and erases its data; nothing was removed. Check that SPEELY_PHYSICAL_SERIAL names the test phone.`,
  );
  await adb.run('uninstall', speelyPackage);
}

const install = spawnSync(adbPath, ['-s', adb.serial, 'install', apkPath], { stdio: 'inherit' });
if (install.status !== 0) throw new Error(`adb install of ${apkPath} on ${adb.serial} failed`);
