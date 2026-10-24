import { webSourceHashes, writeWebBuildEvidence } from './web-build-evidence';
import { bareHttpsOrigin, recordNativeWebOrigin } from './native-web-origin';
import { writeAndroidBuildEvidence } from './native-build-evidence';
import { readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

const platform = process.env.SPEELY_NATIVE_PLATFORM;

if (platform && !['android', 'ios'].includes(platform))
  throw new Error('Native platform must be android or ios');

const original = await readFile('capacitor.config.json', 'utf8');

const config = JSON.parse(original);

const origin = process.env.SPEELY_API_ORIGIN ?? 'http://127.0.0.1:8787';

if (!/^https:\/\//.test(origin) && !/^http:\/\/(127\.0\.0\.1|10\.0\.2\.2):\d+$/.test(origin))
  throw new Error('Debug API must be HTTPS or emulator loopback');

// Only a debug build pointed at a real mail origin claims its links; the others leave them to the web.
const publicWebOrigin = bareHttpsOrigin(
  process.env.SPEELY_PUBLIC_WEB_ORIGIN,
  'SPEELY_PUBLIC_WEB_ORIGIN',
);

// The Gradle build reads this; it names the origin only once these Android assets are synced.
const syncsAndroid = !platform || platform === 'android';

if (syncsAndroid) await recordNativeWebOrigin(undefined);

function run(command: string, args: string[]) {
  const linkOrigin = publicWebOrigin ? { VITE_PUBLIC_WEB_ORIGIN: publicWebOrigin } : {};
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    env: { ...process.env, VITE_API_ORIGIN: origin, ...linkOrigin },
  });
  if (result.status !== 0) throw new Error(`${command} failed`);
}

if (!platform || platform === 'android')
  run('python3', ['scripts/build/prepare-native-android.py']);

if (!platform || platform === 'ios') run('python3', ['scripts/build/prepare-native-ios.py']);

try {
  config.webDir = '.cache/native-web';
  config.plugins = { ...config.plugins, NativeModelFiles: { apiOrigin: origin } };
  await writeFile('capacitor.config.json', JSON.stringify(config, null, 2) + '\n');
  const before = await webSourceHashes();
  run('npm', ['run', 'build', '--', '--mode', 'native-debug', '--outDir', '.cache/native-web']);
  await writeWebBuildEvidence('.cache/native-web', before);
  run('npx', ['cap', 'sync', ...(platform ? [platform] : [])]);
  if (syncsAndroid) await recordNativeWebOrigin(publicWebOrigin);
} finally {
  await writeFile('capacitor.config.json', original);
}

// After the config is restored, so the evidence hashes the committed capacitor.config.json the build derived from.
if (
  syncsAndroid &&
  (await writeAndroidBuildEvidence('android/app/src/main/assets/public')) === 'not-a-checkout'
)
  console.error('not a git checkout: the APK carries no Android build evidence');
