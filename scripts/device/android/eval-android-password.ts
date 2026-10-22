import { _android, expect, type AndroidDevice } from '@playwright/test';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { Store } from '../../../server/store';

const exec = promisify(execFile);

const adb = '/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';

const serial = 'emulator-5556';

const adbTimeout = Number(process.env.SPEELY_ADB_TIMEOUT_MS ?? 60000);

if (!Number.isInteger(adbTimeout) || adbTimeout < 1000 || adbTimeout > 60000)
  throw new Error('ADB timeout must be 1000..60000 ms');

const reportPath =
  process.env.SPEELY_ANDROID_PASSWORD_REPORT ?? 'reports/android-password-eval.json';

const runAdb = (...args: string[]) => exec(adb, ['-s', serial, ...args], { timeout: adbTimeout });

await mkdir('.cache', { recursive: true });

await mkdir('reports', { recursive: true });

const dbPath = `.cache/android-password-${Date.now()}.sqlite`;

let device: AndroidDevice | undefined;

let store: Store | undefined;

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

  console.log('Building Android password test app');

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
  await runAdb('reverse', `tcp:${port}`, `tcp:${port}`);
  await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
  await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');

  device = (await _android.devices()).find(d => d.serial() === serial);
  if (!device) throw new Error('Isolated emulator unavailable');

  let page = await (await device.webView({ pkg: 'app.speely.diary' })).page();
  page.setDefaultTimeout(30000);

  const email = `android-password-${crypto.randomUUID()}@example.test`;
  await page.getByLabel('이름', { exact: true }).fill('Android Password Tester');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByRole('button', { name: '내 가계부 만들기' }).click();
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
  store = await Store.openSqlite(dbPath);
  const user = String(
    (await store.db.prepare('SELECT id FROM users WHERE email=?').get(email))!.id,
  );
  const group = String((await store.groups(user))[0].id);

  const second = await fetch(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: { Origin: 'https://localhost', 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'test-password-123!' }),
  });

  expect(second.status).toBe(200);
  const previousCookie = second.headers.get('set-cookie')!.split(';')[0];

  const settings = page.getByRole('button', { name: /^(설정|설정 열기)$/ });
  await settings.click();

  await page.getByLabel('현재 비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByLabel('새 비밀번호', { exact: true }).fill('native-password-456!');
  await page.getByLabel('새 비밀번호 확인', { exact: true }).fill('native-password-456!');
  await page.getByRole('button', { name: '비밀번호 변경하기', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('비밀번호를 변경했어요');
  expect((await fetch(`${origin}/api/me`, { headers: { Cookie: previousCookie } })).status).toBe(
    401,
  );
  await page.getByLabel('카테고리 이름', { exact: true }).fill('PASSWORD SESSION');
  await page.getByRole('button', { name: '공통 카테고리 추가', exact: true }).click();
  await expect(page.getByLabel('PASSWORD SESSION 이름', { exact: true })).toBeVisible();
  expect((await store.groupCategories(user, group))[0].name).toBe('PASSWORD SESSION');

  results.push({
    flow: 'native password change revokes an independently logged-in session; rotated native cookie/CSRF authorizes a category write',
    passed: true,
  });

  await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
  await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');

  page = await (await device.webView({ pkg: 'app.speely.diary' })).page();
  page.setDefaultTimeout(30000);

  await expect(
    page.getByRole('heading', { name: '우리의 소비 다이어리', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: /^(설정|설정 열기)$/ }).click();
  await page.getByRole('button', { name: '이 계정에서 로그아웃', exact: true }).click();
  await expect(page.getByRole('button', { name: '내 가계부 만들기', exact: true })).toBeVisible();
  expect(await store.db.prepare('SELECT * FROM sessions WHERE user_id=?').all(user)).toHaveLength(
    0,
  );

  const old = await fetch(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: { Origin: 'https://localhost', 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'test-password-123!' }),
  });

  expect(old.status).toBe(401);

  await page.getByRole('button', { name: '이미 계정이 있나요? 로그인', exact: true }).click();

  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('native-password-456!');

  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '우리의 소비 다이어리', exact: true }),
  ).toBeVisible();
  expect(await store.db.prepare('SELECT * FROM sessions WHERE user_id=?').all(user)).toHaveLength(
    1,
  );

  results.push({
    flow: 'relaunch keeps the rotated session; native logout removes it; old credential rejected and fresh native login succeeds',
    passed: true,
  });

  await page.screenshot({ path: 'reports/android-password.png' });
} catch (error) {
  results.push({
    flow: 'Android password test',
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
        serverPid: server.pid,
        createdAt: new Date().toISOString(),
        dbPath,
        deviceConnected: !!device,
        provenance:
          'Android 35 emulator, actual native app/API/SQLite; synthetic account, independent second login and native password UI; no LLM inference or physical device',
        results,
      },
      null,
      2,
    ) + '\n',
  );

  try {
    await store?.close();
    await device?.close();
    if (port) await runAdb('reverse', '--remove', `tcp:${port}`).catch(() => {});
  } finally {
    server.kill('SIGTERM');
  }
}

console.log(results);
