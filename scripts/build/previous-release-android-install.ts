import { spawnSync } from 'node:child_process';
import { speelyPackage } from '../device/android/physical-device';
import { admitStagingTestPhone } from './staging-test-phone';

// Replaces the test phone's Speely app with the previous release's build for the staging upgrade rehearsal.
// Uninstalling erases the app's on-device data, so an installed app built for anything but the deployment
// under test (the user's own beta, say) is refused before anything is removed.

const apkPath = process.argv[2];
if (!apkPath) throw new Error('Name the previous release APK to install');

const { adbPath, adb, hasSpeelyApp } = await admitStagingTestPhone(
  process.env,
  origin =>
    `The upgrade rehearsal replaces only a Speely app built for ${origin}, and erases its data; nothing was removed. Check that SPEELY_PHYSICAL_SERIAL names the test phone.`,
);
if (hasSpeelyApp) await adb.run('uninstall', speelyPackage);

const install = spawnSync(adbPath, ['-s', adb.serial, 'install', apkPath], { stdio: 'inherit' });
if (install.status !== 0) throw new Error(`adb install of ${apkPath} on ${adb.serial} failed`);
