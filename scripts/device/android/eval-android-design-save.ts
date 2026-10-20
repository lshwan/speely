import { startDesignSaveFaultProxy } from '../design-save-fault-proxy';
import { _android, expect, type AndroidDevice } from '@playwright/test';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { androidTestDevice } from './android-test-device';
import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';

const exec = promisify(execFile);

let webBuildEvidence: unknown;

let activePage: import('@playwright/test').Page | undefined;

let firstErrorText: string | undefined;

let queueBefore: number | undefined;
let queueAfter: number | undefined;

const adb = '/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';

const serial = 'emulator-5556';

const adbTimeout = Number(process.env.SPEELY_ADB_TIMEOUT_MS ?? 60000);

if (!Number.isInteger(adbTimeout) || adbTimeout < 1000 || adbTimeout > 60000)
  throw new Error('ADB timeout must be 1000..60000 ms');

const reportPath =
  process.env.SPEELY_ANDROID_DESIGN_SAVE_REPORT ?? 'reports/android-design-save-eval.json';

const runAdb = (...args: string[]) => exec(adb, ['-s', serial, ...args], { timeout: adbTimeout });

await mkdir('.cache', { recursive: true });

await mkdir('reports', { recursive: true });

const dbPath = `.cache/android-design-save-${Date.now()}.sqlite`;

let device: AndroidDevice | undefined;

let testedDevice: Awaited<ReturnType<typeof androidTestDevice>> | undefined;

let testedViewport: { width: number; height: number } | undefined;

const connectedPids: string[] = [];

const results: { flow: string; passed: boolean; error?: string; commandTimedOut?: boolean }[] = [];

let port: string | undefined;

let fault: Awaited<ReturnType<typeof startDesignSaveFaultProxy>> | undefined;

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
  let origin = await new Promise<string>((resolve, reject) => {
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

  fault = await startDesignSaveFaultProxy(origin);
  origin = fault.origin;

  port = new URL(origin).port;
  await runAdb('wait-for-device');

  for (let i = 0; i < 60; i++) {
    if ((await runAdb('shell', 'getprop', 'sys.boot_completed')).stdout.trim() === '1') break;
    if (i === 59) throw new Error('Emulator boot timeout');
    await new Promise(r => setTimeout(r, 1000));
  }

  testedDevice = await androidTestDevice(runAdb);
  console.log('Building Android design save restart test app', testedDevice);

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
  activePage = page;
  page.setDefaultTimeout(30000);

  await page.getByLabel('이름', { exact: true }).fill('Android Design Save Tester');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`android-design-save-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByRole('button', { name: '내 가계부 만들기' }).click();
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  testedViewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await page.getByRole('combobox', { name: '테마', exact: true }).selectOption('peach');
  await page.getByRole('combobox', { name: '글꼴', exact: true }).selectOption('hand');
  const lookup = new DatabaseSync(dbPath, { readOnly: true });

  const ownerId = String(
    lookup.prepare('SELECT id FROM users WHERE name=?').get('Android Design Save Tester')!.id,
  );
  lookup.close();

  const queuedCount = () =>
    page.evaluate(async owner => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open('speely-design-save-requests');
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });

      try {
        return await new Promise<number>((resolve, reject) => {
          const r = db.transaction('requests').objectStore('requests').getAll();
          r.onsuccess = () => resolve(r.result.filter(row => row.ownerId === owner).length);
          r.onerror = () => reject(r.error);
        });
      } finally {
        db.close();
      }
    }, ownerId);

  await page.getByRole('button', { name: '변경 저장', exact: true }).click();
  await expect(page.locator('.banner.error')).toBeVisible({ timeout: 60000 });
  firstErrorText = await page.locator('.banner.error').innerText();

  queueBefore = await queuedCount();
  expect(queueBefore).toBe(1);

  expect(fault.evidence().droppedResponses).toBeGreaterThan(0);
  results.push({
    flow: 'actual API design commit followed by deliberately lost native HTTP response',
    passed: true,
  });

  const restart = async () => {
    await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
    await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');

    page = await connectPage();
    activePage = page;
    page.setDefaultTimeout(30000);
  };

  await restart();
  await expect(page.getByRole('button', { name: '다이어리 꾸미기', exact: true })).toBeVisible({
    timeout: 30000,
  });

  queueAfter = await queuedCount();
  expect(queueAfter).toBe(1);

  const recovery = page.getByRole('region', { name: '디자인 저장 요청 복구' });
  await expect(recovery).toBeVisible({ timeout: 30000 });
  await recovery.getByRole('button', { name: '저장 요청 이어서 확인', exact: true }).click();
  await recovery.screenshot({ path: 'reports/android-design-save-recovery.png' });
  await recovery.getByRole('button', { name: '보관한 저장 요청 확인', exact: true }).click();
  await expect(recovery).toHaveCount(0);

  expect(fault.evidence().resumed).toBe(true);
  expect(fault.evidence().successfulWrites).toBeGreaterThanOrEqual(2);

  results.push({
    flow: 'force-stop and new WebView process restore encrypted request; actual retry acknowledges committed design',
    passed: true,
  });

  await restart();
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await expect(page.getByRole('region', { name: '디자인 저장 요청 복구' })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: '테마', exact: true })).toHaveValue('peach');
  await expect(page.getByRole('combobox', { name: '글꼴', exact: true })).toHaveValue('hand');
  await page.screenshot({ path: 'reports/android-design-save-restored.png' });
  expect(new Set(connectedPids).size).toBe(3);
  const db = new DatabaseSync(dbPath, { readOnly: true });

  try {
    const users = db.prepare('SELECT id FROM users WHERE name=?').all('Android Design Save Tester');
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
    flow: 'second relaunch retains one exact revision-1 design, no pending save request; independent SQLite and current source match',
    passed: true,
  });
} catch (error) {
  await activePage?.screenshot({ path: 'reports/android-design-save-failure.png' }).catch(() => {});

  results.push({
    flow: 'Android design save restart test',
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
        firstErrorText,
        queueBefore,
        queueAfter,
        transportFault: fault?.evidence(),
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
    fault?.close();
    server.kill('SIGTERM');
  }
}

console.log(results);

// A timed-out Playwright channel may keep polling after its promise is abandoned.
// Report and API/ADB cleanup above finish before terminating this standalone CLI.
process.exit(connectionTimedOut ? 1 : (process.exitCode ?? 0));
