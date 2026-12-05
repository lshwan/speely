import { spawnSync } from 'node:child_process';
import {
  acceptanceUrlVariable,
  phoneAcceptanceOrigin,
} from '../../tests/acceptance/helpers/acceptance-target';
import { acceptanceApkPath, acceptanceInstallCommand } from './acceptance-android-build';
import { resolveAndroidBuildJdk } from './android-build-jdk';

// Builds the Android debug app the acceptance suite's phone cases run: its API origin is the deployment named by
// SPEELY_ACCEPTANCE_BASE_URL (HTTPS, never production), so the phone reaches it over the real network, without adb reverse.

const origin = phoneAcceptanceOrigin(process.env[acceptanceUrlVariable]);
const androidBuildJdk = await resolveAndroidBuildJdk(process.env);
if (androidBuildJdk.type === 'refused') throw new Error(androidBuildJdk.message);

function runStep(command: string, args: string[], env: Record<string, string> = {}): void {
  const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed`);
}

runStep('npx', ['tsx', 'scripts/build/native-debug.ts'], {
  SPEELY_NATIVE_PLATFORM: 'android',
  SPEELY_API_ORIGIN: origin,
});
runStep('android/gradlew', ['-p', 'android', ':app:assembleDebug'], {
  JAVA_HOME: androidBuildJdk.javaHome,
});

console.log(`Built ${acceptanceApkPath} for ${origin}. Install it on the test phone with:`);
console.log(`  ${acceptanceInstallCommand}`);
