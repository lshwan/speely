import { _android, expect, type AndroidDevice } from '@playwright/test';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { androidCurrentPage } from './android-current-page';

const exec = promisify(execFile);

const adb = '/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';

const serial = 'emulator-5556';

const adbTimeout = Number(process.env.SPEELY_ADB_TIMEOUT_MS ?? 60000);

if (!Number.isInteger(adbTimeout) || adbTimeout < 1000 || adbTimeout > 60000)
  throw new Error('ADB timeout must be 1000..60000 ms');

const reportPath =
  process.env.SPEELY_ANDROID_NOTIFICATION_REPORT ?? 'reports/android-notification-eval.json';

const runAdb = (...args: string[]) => exec(adb, ['-s', serial, ...args], { timeout: adbTimeout });

await mkdir('.cache', { recursive: true });

await mkdir('reports', { recursive: true });

const dbPath = `.cache/android-notification-${Date.now()}.sqlite`;

let device: AndroidDevice | undefined;

const results: { flow: string; passed: boolean; error?: string; commandTimedOut?: boolean }[] = [];

let port: string | undefined;

const httpTrace: unknown[] = [];

const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
  env: {
    ...process.env,
    PORT: '0',
    SPEELY_TRACE_HTTP: '1',
    SPEELY_DB: dbPath,
    SPEELY_ORIGINS: 'https://localhost',
  },
  stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
});

server.on('message', m => {
  if (
    m &&
    typeof m === 'object' &&
    'type' in m &&
    m.type === 'http-trace' &&
    httpTrace.length < 10000
  )
    httpTrace.push(m);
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

  console.log('Building Android notification test app');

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
  await runAdb(
    'shell',
    'cmd',
    'notification',
    'disallow_listener',
    'app.speely.diary/.FinancialNotificationListener',
  );
  await runAdb('reverse', `tcp:${port}`, `tcp:${port}`);
  await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
  await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');

  device = (await _android.devices()).find(d => d.serial() === serial);
  if (!device) throw new Error('Isolated emulator unavailable');

  let page = await (await device.webView({ pkg: 'app.speely.diary' })).page();
  page.setDefaultTimeout(30000);

  const email = `android-notification-${crypto.randomUUID()}@example.test`;
  await page.getByLabel('이름', { exact: true }).fill('Android Notification Tester');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByRole('button', { name: '내 가계부 만들기' }).click();
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
  await page.getByRole('button', { name: /^(설정|설정 열기)$/ }).click();
  await expect(page.getByText('앱 알림 접근: 허용 필요', { exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: '새 결제 알림 모으기', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Speely', exact: true }).check();
  await page.getByRole('button', { name: '수집 설정 저장', exact: true }).click();

  await expect(async () => {
    const result = await runAdb('shell', 'dumpsys', 'activity', 'activities');
    const resumed = result.stdout
      .split('\n')
      .find(line => /topResumedActivity=|mResumedActivity:/.test(line));
    expect(resumed).toMatch(/com\.android\.settings\/[^\n]*NotificationAccess/);
  }).toPass({ timeout: 15000 });

  await runAdb('shell', 'input', 'keyevent', 'KEYCODE_BACK');

  await expect
    .poll(
      async () => {
        const returned =
          (await runAdb('shell', 'dumpsys', 'activity', 'activities')).stdout
            .split('\n')
            .find(line => /topResumedActivity=|mResumedActivity:/.test(line)) ?? '';
        return /app\.speely\.diary\/\.MainActivity/.test(returned);
      },
      { timeout: 10000, message: 'App must resume from OS settings before WebView interaction' },
    )
    .toBe(true);

  await page.getByRole('button', { name: '알림 접근 상태 확인', exact: true }).click();
  await expect(
    page.getByText('알림 접근 권한이 없어 선택한 앱의 결제 알림을 가져올 수 없어요.', {
      exact: false,
    }),
  ).toBeVisible();
  results.push({
    flow: 'unapproved notification access warns and save opens actual OS settings',
    passed: true,
  });
  // Deliberately an OS-command grant test, not evidence of tapping the Settings grant UI.
  await runAdb(
    'shell',
    'cmd',
    'notification',
    'allow_listener',
    'app.speely.diary/.FinancialNotificationListener',
  );
  await page.getByRole('button', { name: '알림 접근 상태 확인', exact: true }).click();
  await expect(page.getByText('앱 알림 접근: 허용됨', { exact: true })).toBeVisible();

  await expect
    .poll(
      async () => {
        await page.getByRole('button', { name: '알림 접근 상태 확인', exact: true }).click();
        return page.getByText('알림 전달 연결: 연결됨', { exact: true }).count();
      },
      { timeout: 30000 },
    )
    .toBe(1);

  await runAdb(
    'shell',
    'cmd',
    'notification',
    'disallow_listener',
    'app.speely.diary/.FinancialNotificationListener',
  );
  await page.getByRole('button', { name: '알림 접근 상태 확인', exact: true }).click();
  await expect(page.getByText('앱 알림 접근: 허용 필요', { exact: true })).toBeVisible();
  await expect(page.getByText(/^알림 전달 연결:/)).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Speely', exact: true })).toBeChecked();

  await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
  await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');

  page = await androidCurrentPage(device, () => runAdb('shell', 'pidof', 'app.speely.diary'));
  page.setDefaultTimeout(30000);

  await expect(
    page.getByRole('heading', { name: '우리의 소비 다이어리', exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await page.getByRole('button', { name: /^(설정|설정 열기)$/ }).click();
  await expect(page.getByText('앱 알림 접근: 허용 필요', { exact: true })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Speely', exact: true })).toBeChecked();

  results.push({
    flow: 'actual OS grant/revoke state refresh and restart preserve selection and show true permission state',
    passed: true,
  });

  await page.getByRole('button', { name: '알림 접근 상태 확인', exact: true }).click();
  await page.screenshot({ path: 'reports/android-notification-access.png' });
} catch (error) {
  if (device) {
    try {
      const failurePage = await (await device.webView({ pkg: 'app.speely.diary' })).page();
      await failurePage.screenshot({ path: 'reports/android-notification-at-failure.png' });
      console.log(
        'UI at failure:',
        (await failurePage.locator('main').innerText({ timeout: 2000 })).slice(0, 500),
      );
    } catch {}
  }

  if (port)
    try {
      console.log(
        'API health at failure:',
        (await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(3000) }))
          .status,
      );
    } catch {
      console.log('API unreachable at failure');
    }

  results.push({
    flow: 'Android notification test',
    passed: false,
    error: String(error),
    commandTimedOut: !!(error && typeof error === 'object' && 'killed' in error && error.killed),
  });

  process.exitCode = 1;
} finally {
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        httpTrace,
        serverPid: server.pid,
        createdAt: new Date().toISOString(),
        dbPath,
        deviceConnected: !!device,
        provenance:
          'Android 35 emulator, actual native app/API/SQLite; synthetic account, actual settings launch and OS-command listener grant/revoke; no bank notification sample; no LLM inference or physical device',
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
