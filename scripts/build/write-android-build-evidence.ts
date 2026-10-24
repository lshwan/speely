import { writeAndroidBuildEvidence } from './native-build-evidence';

// Run by android/app/build.gradle before every debug build, from the repository root: writes the APK's Android
// build evidence into the generated assets directory it is given, so the hashes are of what this build compiles.

const assetsDirectory = process.argv[2];

if (!assetsDirectory)
  throw new Error('usage: write-android-build-evidence.ts <generated assets directory>');

if ((await writeAndroidBuildEvidence(assetsDirectory)) === 'not-a-checkout')
  process.stderr.write('not a git checkout: the APK carries no Android build evidence\n');
