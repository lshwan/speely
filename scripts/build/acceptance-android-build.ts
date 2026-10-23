/** Where Gradle leaves the debug app scripts/build/acceptance-android.ts builds. */
export const acceptanceApkPath = 'android/app/build/outputs/apk/debug/app-debug.apk';

export const acceptanceInstallCommand =
  'SPEELY_PHYSICAL_SERIAL=<serial> npm run acceptance:android-install';

/** What to run when the phone's installed app is not built for the deployment under test. */
export function acceptanceBuildInstructions(origin: string): string {
  return [
    'Build and install the acceptance build for this deployment:',
    `  SPEELY_ACCEPTANCE_BASE_URL=${origin} npx tsx scripts/build/acceptance-android.ts`,
    `  ${acceptanceInstallCommand}`,
    'If adb install reports INSTALL_FAILED_UPDATE_INCOMPATIBLE, the installed build is signed differently; uninstalling it erases its on-device data.',
  ].join('\n');
}
