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
  process.env.SPEELY_ANDROID_DESIGN_CONFLICT_REPORT ?? 'reports/android-design-conflict-eval.json';

const runAdb = (...args: string[]) => exec(adb, ['-s', serial, ...args], { timeout: adbTimeout });

await mkdir('.cache', { recursive: true });

await mkdir('reports', { recursive: true });

const dbPath = `.cache/android-design-conflict-${Date.now()}.sqlite`;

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

  const email = `android-conflict-${crypto.randomUUID()}@example.test`,
    password = 'test-password-123!';

  await page.getByLabel('이름', { exact: true }).fill('Android Design Conflict Tester');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill(password);
  await page.getByRole('button', { name: '내 가계부 만들기' }).click();
  await expect(page.getByRole('button', { name: '다이어리 꾸미기', exact: true })).toBeVisible();
  testedViewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));

  // A separate authenticated session represents another device; no DB write bypass.
  const login = await fetch(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: { Origin: 'https://localhost', 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });

  expect(login.status).toBe(200);

  const auth = await login.json(),
    cookie = login.headers.get('set-cookie')!.split(';')[0];

  async function request(path: string, method = 'GET', data?: unknown, expected = 200) {
    const response = await fetch(`${origin}/api${path}`, {
      method,
      headers: {
        Origin: 'https://localhost',
        Cookie: cookie,
        'x-csrf-token': auth.csrf,
        ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: AbortSignal.timeout(15000),
    });

    const json = await response.json();
    expect(response.status, JSON.stringify(json)).toBe(expected);
    return json;
  }

  const me = await request('/me'),
    group = me.groups[0].id;

  const read = () => request(`/groups/${group}/dashboards`);
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await page.getByRole('button', { name: '저장하기', exact: true }).click();
  await expect(page.locator('.banner.success')).toContainText('저장했어요');
  let finalDocument: unknown;

  for (const choice of ['server', 'local'] as const) {
    console.log('Native design conflict', choice);
    const before = (await read())[0];
    await page.getByRole('combobox', { name: '테마', exact: true }).selectOption('sage');
    await page.getByRole('combobox', { name: '글꼴', exact: true }).selectOption('hand');
    const localDocument = { ...before.document, theme: 'sage', font: 'hand' };
    const remoteDocument = {
      ...before.document,
      theme: choice === 'server' ? 'peach' : 'midnight',
      font: 'sans',
    };
    await request(`/groups/${group}/dashboards/${before.id}`, 'PUT', {
      revision: before.revision,
      document: remoteDocument,
    });
    await page.getByRole('button', { name: '변경 저장', exact: true }).click();
    const panel = page.getByRole('region', { name: '디자인 저장 충돌' });
    await expect(
      panel.getByRole('button', { name: '현재 편집으로 다시 저장', exact: true }),
    ).toBeEnabled();

    await expect(panel).toBeFocused();
    await expect(panel.getByRole('heading').first()).toBeInViewport();

    await expect(page.getByRole('combobox', { name: '테마', exact: true })).toHaveValue('sage');
    await panel.getByText('서버 최신 디자인 미리보기', { exact: true }).click();
    await expect(panel.locator('.preview-card')).not.toHaveCount(0);
    await page.screenshot({ path: `reports/android-design-conflict-${choice}.png` });

    if (choice === 'server') {
      await panel.getByRole('button', { name: '최신 디자인 사용', exact: true }).click();
      finalDocument = remoteDocument;
    } else {
      const current = (await read())[0];
      await request(`/groups/${group}/dashboards/${before.id}`, 'PUT', {
        revision: current.revision,
        document: { ...current.document, theme: 'paper' },
      });
      await panel.getByRole('button', { name: '현재 편집으로 다시 저장', exact: true }).click();
      await expect(panel.getByText('종이 위의 일상', { exact: true })).toHaveCount(1);
      await expect(
        panel.getByRole('button', { name: '현재 편집으로 다시 저장', exact: true }),
      ).toBeEnabled();
      expect((await read())[0].revision).toBe(4);

      await panel.getByRole('button', { name: '현재 편집으로 다시 저장', exact: true }).click();
      finalDocument = localDocument;
    }

    await expect(panel).toHaveCount(0);

    const rows = await read();
    expect(rows).toHaveLength(1);
    expect(rows[0].document).toEqual(finalDocument);
    expect(rows[0].revision).toBe(choice === 'server' ? 2 : 5);

    results.push({
      flow: `${choice}: real native conflict, local edit preserved, explicit choice and exact single document`,
      passed: true,
    });
  }

  await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
  await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');

  page = await connectPage();
  page.setDefaultTimeout(30000);

  await expect(page.locator('.app')).toHaveClass(/theme-sage/);
  await expect(page.locator('.diary-grid').last()).toHaveClass(/font-hand/);

  const db = new DatabaseSync(dbPath, { readOnly: true });

  try {
    const rows = db.prepare('SELECT * FROM dashboards').all();
    expect(rows).toHaveLength(1);
    expect(rows[0].revision).toBe(5);
    expect(rows[0].user_id).toBe(me.user.id);
    expect(rows[0].group_id).toBe(group);
    expect(JSON.parse(String(rows[0].payload))).toEqual(finalDocument);

    expect(db.prepare('SELECT COUNT(*) AS count FROM transactions').get()!.count).toBe(0);
  } finally {
    db.close();
  }

  await verifyRecordedWebBuildEvidence(webBuildEvidence);

  results.push({
    flow: 'restart sage/hand design; independent SQLite one exact revision-5 document, owner/group and no transactions',
    passed: true,
  });
} catch (error) {
  results.push({
    flow: 'Android design conflict test',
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
