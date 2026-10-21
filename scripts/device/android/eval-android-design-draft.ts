import { _android, expect, type AndroidDevice } from '@playwright/test';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { androidTestDevice } from './android-test-device';
import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';

const exec = promisify(execFile);

let webBuildEvidence: unknown;

const adb = '/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';

const serial = 'emulator-5556';

const adbTimeout = Number(process.env.SPEELY_ADB_TIMEOUT_MS ?? 60000);

if (!Number.isInteger(adbTimeout) || adbTimeout < 1000 || adbTimeout > 60000)
  throw new Error('ADB timeout must be 1000..60000 ms');

const reportPath =
  process.env.SPEELY_ANDROID_DESIGN_DRAFT_REPORT ?? 'reports/android-design-draft-eval.json';

const runAdb = (...args: string[]) => exec(adb, ['-s', serial, ...args], { timeout: adbTimeout });

await mkdir('.cache', { recursive: true });

await mkdir('reports', { recursive: true });

const dbPath = `.cache/android-design-draft-${Date.now()}.sqlite`;

let device: AndroidDevice | undefined;

let testedDevice: Awaited<ReturnType<typeof androidTestDevice>> | undefined;

let testedViewport: { width: number; height: number } | undefined;

const connectedPids: string[] = [];

const results: { flow: string; passed: boolean; error?: string; commandTimedOut?: boolean }[] = [];

let port: string | undefined;

let connectionTimedOut = false;

async function connectionDeadline<T>(
  label: string,
  work: Promise<T>,
  milliseconds = 60000,
): Promise<T> {
  console.log(label);
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          connectionTimedOut = true;
          reject(new Error(`${label}: connection deadline exceeded`));
        }, milliseconds);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

_android.setDefaultTimeout(30000);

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

  testedDevice = await androidTestDevice(runAdb);
  console.log('Building Android draft test app', testedDevice);

  await exec('npx', ['tsx', 'scripts/build/native-debug.ts'], {
    env: { ...process.env, SPEELY_NATIVE_PLATFORM: 'android', SPEELY_API_ORIGIN: origin },
    maxBuffer: 5_000_000,
    timeout: 600000,
  });

  webBuildEvidence = JSON.parse(
    await readFile('android/app/src/main/assets/public/speely-web-build.json', 'utf8'),
  );
  await verifyRecordedWebBuildEvidence(webBuildEvidence);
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

  device = (await connectionDeadline('Connecting Android automation', _android.devices())).find(
    d => d.serial() === serial,
  );
  if (!device) throw new Error('Isolated emulator unavailable');

  const connectPage = () =>
    connectionDeadline(
      'Connecting current app WebView',
      (async () => {
        let pid = '';

        for (let attempt = 0; attempt < 40; attempt++) {
          pid = (
            await runAdb('shell', 'pidof', 'app.speely.diary').catch(() => ({ stdout: '' }))
          ).stdout.trim();
          if (/^\d+$/.test(pid)) break;
          await new Promise(resolve => setTimeout(resolve, 250));
        }

        if (!/^\d+$/.test(pid)) throw new Error('Current app process unavailable');

        console.log('Selecting current WebView process', pid);
        connectedPids.push(pid);

        return await (
          await device!.webView({ socketName: `webview_devtools_remote_${pid}` })
        ).page();
      })(),
    );

  let page = await connectPage();
  page.setDefaultTimeout(30000);

  await page.getByLabel('이름', { exact: true }).fill('Android Design Draft Tester');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`android-design-draft-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByRole('button', { name: '내 가계부 만들기' }).click();
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  testedViewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await page.getByRole('combobox', { name: '테마', exact: true }).selectOption('peach');
  await page.getByRole('combobox', { name: '글꼴', exact: true }).selectOption('hand');
  await page.getByRole('button', { name: '디자인 기기에 보관', exact: true }).click();
  await expect(
    page.getByRole('region', { name: '디자인 초안 보관' }).getByRole('status'),
  ).toContainText('암호화');
  results.push({ flow: 'explicit design draft saved in real Android WebView', passed: true });

  const restart = async () => {
    await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
    await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');

    page = await connectPage();
    page.setDefaultTimeout(30000);
  };

  await restart();
  await page.getByRole('button', { name: '디자인 초안 이어 쓰기', exact: true }).click();
  await page.getByRole('button', { name: '보관한 디자인으로 바꾸기', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '테마', exact: true })).toHaveValue('peach');
  await expect(page.getByRole('combobox', { name: '글꼴', exact: true })).toHaveValue('hand');
  await page.getByRole('button', { name: '변경 저장', exact: true }).click();
  await expect(
    page.getByRole('region', { name: '디자인 초안 보관' }).getByRole('status'),
  ).toContainText('초안을 정리했어요');
  results.push({
    flow: 'force-stop/relaunch restores peach/hand design and server save clears draft',
    passed: true,
  });
  await restart();
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await expect(page.getByRole('button', { name: '디자인 기기에 보관', exact: true })).toBeEnabled();
  await expect(
    page.getByRole('button', { name: '디자인 초안 이어 쓰기', exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: '테마', exact: true })).toHaveValue('peach');
  await expect(page.getByRole('combobox', { name: '글꼴', exact: true })).toHaveValue('hand');
  await page.screenshot({ path: 'reports/android-design-draft-restored.png' });
  const db = new DatabaseSync(dbPath, { readOnly: true });

  try {
    const users = db
      .prepare('SELECT id FROM users WHERE name=?')
      .all('Android Design Draft Tester');
    expect(users).toHaveLength(1);

    const rows = db.prepare('SELECT * FROM dashboards').all();
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe(users[0].id);
    expect(rows[0].revision).toBe(1);

    expect(JSON.parse(String(rows[0].payload))).toMatchObject({
      theme: 'peach',
      font: 'hand',
      title: '우리의 소비 다이어리',
    });
    expect(db.prepare('SELECT COUNT(*) AS count FROM transactions').get()!.count).toBe(0);
  } finally {
    db.close();
  }

  await verifyRecordedWebBuildEvidence(webBuildEvidence);

  results.push({
    flow: 'second relaunch retains one exact revision-1 design, no resumable draft; independent SQLite and current source match',
    passed: true,
  });
} catch (error) {
  results.push({
    flow: 'Android draft test',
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
        webBuildEvidence,
        serverPid: server.pid,
        createdAt: new Date().toISOString(),
        dbPath,
        deviceConnected: !!device,
        provenance:
          'synthetic scenario; real native app/API/SQLite only for reached stages; no model inference',
        testedDevice,
        testedViewport,
        connectedPids,
        results,
      },
      null,
      2,
    ) + '\n',
  );

  // Close local services even if the device connection cleanup fails.
  try {
    await connectionDeadline(
      'Closing Android automation',
      device?.close() ?? Promise.resolve(),
      15000,
    ).catch(() => {});
    if (port) await runAdb('reverse', '--remove', `tcp:${port}`).catch(() => {});
  } finally {
    server.kill('SIGTERM');
  }
}

console.log(results);

// A timed-out Playwright channel may keep polling after its promise is abandoned.
// Report and API/ADB cleanup above finish before terminating this standalone CLI.
process.exit(connectionTimedOut ? 1 : (process.exitCode ?? 0));
