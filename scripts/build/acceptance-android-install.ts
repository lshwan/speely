import { spawnSync } from 'node:child_process';
import { phoneAdbPath } from '../../tests/acceptance/helpers/phone-settings';
import { acceptanceApkPath } from './acceptance-android-build';

// Installs the build scripts/build/acceptance-android.ts made on the test phone SPEELY_PHYSICAL_SERIAL names,
// replacing the installed app and keeping its data.

const serial = process.env.SPEELY_PHYSICAL_SERIAL;
if (!serial)
  throw new Error('SPEELY_PHYSICAL_SERIAL names no test phone to install the acceptance build on');

const install = spawnSync(
  phoneAdbPath(process.env),
  ['-s', serial, 'install', '-r', acceptanceApkPath],
  { stdio: 'inherit' },
);
if (install.status !== 0)
  throw new Error(`adb install of ${acceptanceApkPath} on ${serial} failed`);
