import { webSourceHashes, writeWebBuildEvidence } from './web-build-evidence';
import { bareHttpsOrigin, recordNativeWebOrigin } from './native-web-origin';
import { readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

const platform = process.env.SPEELY_NATIVE_PLATFORM;

if (!platform || !['android', 'ios'].includes(platform))
  throw new Error('SPEELY_NATIVE_PLATFORM을 android 또는 ios로 지정하세요.');

const origin = process.env.SPEELY_API_ORIGIN;

if (!origin)
  throw new Error('테스트 배포에 연결할 HTTPS 서버 주소 SPEELY_API_ORIGIN이 필요합니다.');

const parsed = new URL(origin);

if (
  parsed.protocol !== 'https:' ||
  parsed.username ||
  parsed.password ||
  parsed.pathname !== '/' ||
  parsed.search ||
  parsed.hash
)
  throw new Error('서버 주소는 사용자 정보·경로·쿼리가 없는 HTTPS origin이어야 합니다.');

const original = await readFile('capacitor.config.json', 'utf8');

const config = JSON.parse(original);

// Mail links come from SPEELY_PUBLIC_WEB_ORIGIN on the server; production serves web and API from one origin.
const publicWebOrigin =
  bareHttpsOrigin(process.env.SPEELY_PUBLIC_WEB_ORIGIN, 'SPEELY_PUBLIC_WEB_ORIGIN') ??
  parsed.origin;

// The Gradle build reads this; it names the origin only once these Android assets are synced.
const syncsAndroid = platform === 'android';

if (syncsAndroid) await recordNativeWebOrigin(undefined);

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_API_ORIGIN: parsed.origin,
      VITE_PUBLIC_WEB_ORIGIN: publicWebOrigin,
    },
  });
  if (result.status !== 0) throw new Error(`${command} failed`);
}

if (!platform || platform === 'android')
  run('python3', ['scripts/build/prepare-native-android.py']);

if (platform === 'ios') run('python3', ['scripts/build/prepare-native-ios.py']);

try {
  config.webDir = '.cache/release-web';
  config.loggingBehavior = 'none';
  config.server = { androidScheme: 'https' };
  config.plugins = { ...config.plugins, NativeModelFiles: { apiOrigin: parsed.origin } };
  await writeFile('capacitor.config.json', JSON.stringify(config, null, 2) + '\n');
  const before = await webSourceHashes();
  run('npm', ['run', 'build', '--', '--mode', 'native-release', '--outDir', '.cache/release-web']);
  await writeWebBuildEvidence('.cache/release-web', before);
  run('npx', ['cap', 'sync', platform]);
  if (syncsAndroid) await recordNativeWebOrigin(publicWebOrigin);
} finally {
  await writeFile('capacitor.config.json', original);
}

console.log('배포용 웹 자산을 동기화했습니다. 플랫폼 서명·설치 검증과 제출은 별도 단계입니다.');
