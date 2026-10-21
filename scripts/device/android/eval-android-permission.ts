import { _android, expect, type AndroidDevice } from '@playwright/test';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';

const exec = promisify(execFile);

const adb = '/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';

const serial = 'emulator-5556';

const adbTimeout = Number(process.env.SPEELY_ADB_TIMEOUT_MS ?? 60000);

if (!Number.isInteger(adbTimeout) || adbTimeout < 1000 || adbTimeout > 60000)
  throw new Error('ADB timeout must be 1000..60000 ms');

const reportPath =
  process.env.SPEELY_ANDROID_PERMISSION_REPORT ?? 'reports/android-permission-eval.json';

const runAdb = (...args: string[]) => exec(adb, ['-s', serial, ...args], { timeout: adbTimeout });

await mkdir('.cache', { recursive: true });

await mkdir('reports', { recursive: true });

const dbPath = `.cache/android-permission-${Date.now()}.sqlite`;

let device: AndroidDevice | undefined;

const results: { flow: string; passed: boolean; error?: string; commandTimedOut?: boolean }[] = [];

let port: string | undefined;

const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
  env: { ...process.env, PORT: '0', SPEELY_DB: dbPath, SPEELY_ORIGINS: 'https://localhost' },
  stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
});

try {
  const origin = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('API startup timeout')), 30000);

    server.on('error', e => {
      clearTimeout(timer);
      reject(e);
    });

    server.on('exit', code => {
      clearTimeout(timer);
      reject(new Error(`API exited ${code}`));
    });

    server.on('message', m => {
      if (
        m &&
        typeof m === 'object' &&
        'type' in m &&
        m.type === 'ready' &&
        'address' in m &&
        typeof m.address === 'string'
      ) {
        clearTimeout(timer);
        resolve(m.address);
      }
    });
  });

  port = new URL(origin).port;
  await runAdb('wait-for-device');

  for (let i = 0; i < 60; i++) {
    if ((await runAdb('shell', 'getprop', 'sys.boot_completed')).stdout.trim() === '1') break;
    if (i === 59) throw new Error('Emulator boot timeout');
    await new Promise(r => setTimeout(r, 1000));
  }

  console.log('Building Android permission test app');

  await exec('npx', ['tsx', 'scripts/build/native-debug.ts'], {
    env: { ...process.env, SPEELY_NATIVE_PLATFORM: 'android', SPEELY_API_ORIGIN: origin },
    maxBuffer: 5_000_000,
    timeout: 600000,
  });

  console.log('Native assets ready; compiling APK');

  await exec('./gradlew', ['assembleDebug'], {
    cwd: 'android',
    env: {
      ...process.env,
      JAVA_HOME: '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
    },
    maxBuffer: 5_000_000,
    timeout: 600000,
  });

  console.log('APK ready; installing and opening test app');
  await runAdb('install', '-r', 'android/app/build/outputs/apk/debug/app-debug.apk');
  await runAdb('shell', 'pm', 'revoke', 'app.speely.diary', 'android.permission.RECEIVE_SMS');
  await runAdb(
    'shell',
    'pm',
    'clear-permission-flags',
    'app.speely.diary',
    'android.permission.RECEIVE_SMS',
    'user-set',
    'user-fixed',
  );
  await runAdb('reverse', `tcp:${port}`, `tcp:${port}`);
  await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
  await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');

  device = (await _android.devices()).find(d => d.serial() === serial);
  if (!device) throw new Error('Isolated emulator unavailable');

  let page = await (await device.webView({ pkg: 'app.speely.diary' })).page();
  page.setDefaultTimeout(30000);

  async function choosePermission(choice: 'allow' | 'deny') {
    for (let attempt = 0; attempt < 10; attempt++) {
      await runAdb('shell', 'uiautomator', 'dump', '/data/local/tmp/speely-permission.xml');
      const xml = (await runAdb('shell', 'cat', '/data/local/tmp/speely-permission.xml')).stdout;
      const node = xml
        .match(/<node\b[^>]*>/g)
        ?.find(
          node =>
            node.includes('permissioncontroller') &&
            node.includes(`:id/permission_${choice}_button`),
        );
      const bounds = node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);

      if (bounds) {
        await runAdb(
          'shell',
          'input',
          'tap',
          String(Math.round((Number(bounds[1]) + Number(bounds[3])) / 2)),
          String(Math.round((Number(bounds[2]) + Number(bounds[4])) / 2)),
        );
        return;
      }

      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    throw new Error(`Expected native SMS ${choice} permission button was not found`);
  }

  const email = `android-permission-${crypto.randomUUID()}@example.test`;
  await page.getByLabel('이름', { exact: true }).fill('Android Permission Tester');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByRole('button', { name: '내 가계부 만들기' }).click();
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
  await page.getByRole('button', { name: /^(설정|설정 열기)$/ }).click();
  await expect(page.getByText('문자 권한: 허용 필요', { exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: '새 결제 알림 모으기', exact: true }).check();
  await page.getByLabel('카드 문자 발신 번호 (쉼표로 구분)', { exact: true }).fill('15881234');
  await page.getByRole('button', { name: '수집 설정 저장', exact: true }).click();
  await choosePermission('deny');
  await expect(page.getByRole('button', { name: '수집 설정 저장', exact: true })).toBeEnabled();
  await expect(page.getByText('문자 권한: 허용 필요', { exact: true })).toBeVisible();
  await expect(
    page.getByText('문자 권한이 없어 새 문자를 가져올 수 없어요.', { exact: false }),
  ).toBeVisible();
  results.push({
    flow: 'real OS SMS permission denial remains visible without implying collection works',
    passed: true,
  });
  await page.getByRole('button', { name: '수집 설정 저장', exact: true }).click();
  await choosePermission('allow');
  await expect(page.getByText('문자 권한: 허용됨', { exact: true })).toBeVisible();
  await runAdb(
    'emu',
    'sms',
    'send',
    '15881234',
    '삼성카드 승인 9,000원 KRW PERMISSIONCAFE 2026-09-09 12:30 일시불',
  );

  await expect(async () => {
    await page.getByRole('button', { name: '새로고침', exact: true }).click();
    await expect(page.locator('.rule-row').filter({ hasText: 'PERMISSIONCAFE' })).toHaveCount(1);
  }).toPass({ timeout: 20000 });

  const stored = (
    await runAdb(
      'shell',
      'run-as',
      'app.speely.diary',
      'cat',
      'shared_prefs/speely_private_capture.xml',
    )
  ).stdout;

  expect(stored).not.toContain('PERMISSIONCAFE');
  expect(stored).toContain('queue');

  results.push({
    flow: 'real OS SMS permission approval enables selected sender capture in encrypted inbox',
    passed: true,
  });

  await runAdb('shell', 'pm', 'revoke', 'app.speely.diary', 'android.permission.RECEIVE_SMS');
  await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
  await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');

  page = await (await device.webView({ pkg: 'app.speely.diary' })).page();
  page.setDefaultTimeout(30000);

  await expect(
    page.getByRole('heading', { name: '우리의 소비 다이어리', exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await page.getByRole('button', { name: /^(설정|설정 열기)$/ }).click();
  await page.getByRole('button', { name: '문자 권한 상태 확인', exact: true }).click();
  await expect(page.getByText('문자 권한: 허용 필요', { exact: true })).toBeVisible();
  await expect(
    page.getByText('문자 권한이 없어 새 문자를 가져올 수 없어요.', { exact: false }),
  ).toBeVisible();
  await expect(page.locator('.rule-row').filter({ hasText: 'PERMISSIONCAFE' })).toHaveCount(1);

  results.push({
    flow: 'OS permission revocation and process restart show permission-required state while preserving prior encrypted inbox',
    passed: true,
  });

  await page.screenshot({ path: 'reports/android-permission.png' });
} catch (error) {
  results.push({
    flow: 'Android permission test',
    passed: false,
    error: String(error),
    commandTimedOut: !!(error && typeof error === 'object' && 'killed' in error && error.killed),
  });

  process.exitCode = 1;

  // Preserve OS evidence even if the old WebView connection died during restart.
  try {
    await runAdb('shell', 'uiautomator', 'dump', '/data/local/tmp/speely-permission-failure.xml');
    const xml = (await runAdb('shell', 'cat', '/data/local/tmp/speely-permission-failure.xml'))
      .stdout;
    await writeFile(reportPath.replace(/\.json$/, '.failure.xml'), xml);
  } catch {}
} finally {
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        serverPid: server.pid,
        createdAt: new Date().toISOString(),
        dbPath,
        deviceConnected: !!device,
        provenance:
          'Android 35 emulator, actual native app/API/SQLite; synthetic account, actual OS deny/allow dialog and synthetic SMS capture; no LLM inference or physical device',
        results,
      },
      null,
      2,
    ) + '\n',
  );

  try {
    await device?.close();
    if (port) await runAdb('reverse', '--remove', `tcp:${port}`).catch(() => {});
  } finally {
    server.kill('SIGTERM');
  }
}

console.log(results);
