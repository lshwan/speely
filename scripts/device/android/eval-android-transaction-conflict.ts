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
  process.env.SPEELY_ANDROID_CONFLICT_REPORT ?? 'reports/android-transaction-conflict-eval.json';

const runAdb = (...args: string[]) => exec(adb, ['-s', serial, ...args], { timeout: adbTimeout });

await mkdir('.cache', { recursive: true });

await mkdir('reports', { recursive: true });

const dbPath = `.cache/android-transaction-conflict-${Date.now()}.sqlite`;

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

  await page.getByLabel('이름', { exact: true }).fill('Android Conflict Tester');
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

  const read = () => request(`/groups/${group}/transactions`);
  const cases: {
    id: string;
    category: string;
    revision: number;
    payerId: string | null;
    consumerId: string | null;
  }[] = [];

  for (const mode of ['confirm', 'people'] as const)
    for (const choice of ['server', 'local'] as const) {
      console.log('Native transaction conflict scenario', mode, choice);

      const tag = `${mode}-${choice}`,
        merchant = `충돌카페-${tag}`,
        other = `편집유지-${tag}`;

      const base = {
        issuer: '삼성',
        amount: 9000,
        currency: 'KRW',
        date: `2026-09-0${cases.length + 1}`,
        time: `${10 + cases.length * 2}:30`,
        kind: 'purchase',
        installments: 1,
        category: '카페',
        classification: 'suggested',
        source: 'paste',
        sourceKey: null,
        refundOf: null,
        payerId: null,
        consumerId: null,
        groupCategoryId: null,
      };

      await request(`/groups/${group}/transactions`, 'POST', {
        transactions: [
          { ...base, clientId: crypto.randomUUID(), merchant },
          { ...base, clientId: crypto.randomUUID(), merchant: other, amount: 3000 },
        ],
      });

      const original = (await read()).find((r: any) => r.merchant === merchant);

      await request(`/groups/${group}/transactions`, 'POST', {
        transactions: [
          {
            ...base,
            clientId: crypto.randomUUID(),
            merchant: `연결환불-${tag}`,
            amount: 1000,
            kind: 'refund',
            refundOf: original.id,
          },
        ],
      });

      await page.reload();
      await page.getByRole('button', { name: /^분류 확인(?: \d+)?$/ }).click();

      await page.getByRole('combobox', { name: `${other} 분류`, exact: true }).selectOption('교통');
      const row = () =>
        page
          .locator('.transaction')
          .filter({ has: page.locator('.transaction-detail strong', { hasText: merchant }) });

      if (mode === 'confirm')
        await page
          .getByRole('combobox', { name: `${merchant} 분류`, exact: true })
          .selectOption('쇼핑');
      else {
        await page.getByRole('button', { name: '소비 내역', exact: true }).click();
        await row().locator('summary').click();
        await row()
          .getByRole('combobox', { name: `${merchant} 카드 소유자`, exact: true })
          .selectOption(me.user.id);
      }

      await request(
        `/groups/${group}/transactions/${original.id}${mode === 'people' ? '/people' : ''}`,
        mode === 'confirm' ? 'PATCH' : 'PUT',
        mode === 'confirm'
          ? {
              revision: original.revision,
              category: '식비',
              payerId: null,
              consumerId: me.user.id,
              groupCategoryId: null,
            }
          : { revision: original.revision, payerId: null, consumerId: me.user.id },
      );

      if (mode === 'confirm')
        await page.getByRole('button', { name: `${merchant} 확인`, exact: true }).click();
      else await row().getByRole('button', { name: '사람 정보 저장', exact: true }).click();

      const panel = page.getByRole('region', { name: '소비 내역 수정 충돌' });
      await expect(panel.getByText('서버 최신 내역', { exact: true })).toBeVisible();

      await expect(panel).toBeFocused();
      await expect(panel.getByRole('heading').first()).toBeInViewport();

      await page.screenshot({ path: `reports/android-transaction-conflict-${tag}.png` });

      if (choice === 'server')
        await panel.getByRole('button', { name: '최신 내역 사용', exact: true }).click();
      else {
        await request(`/groups/${group}/transactions/${original.id}/people`, 'PUT', {
          revision: 2,
          payerId: me.user.id,
          consumerId: me.user.id,
        });
        await panel.getByRole('button', { name: '요청 값으로 다시 저장', exact: true }).click();
        // Native HTTP bypasses browser response events: inspect actual API revision,
        // then wait for the panel's latest snapshot before an explicit second retry.
        await expect(page.locator('.banner.error')).toContainText(
          '다른 기기에서 바뀐 내역과 요청 값을 확인',
        );
        await expect(
          panel.getByRole('button', { name: '요청 값으로 다시 저장', exact: true }),
        ).toBeEnabled();
        expect((await read()).find((r: any) => r.id === original.id).revision).toBe(3);
        await panel.getByRole('button', { name: '요청 값으로 다시 저장', exact: true }).click();
      }

      await expect(panel).toHaveCount(0);
      await page.getByRole('button', { name: /^분류 확인(?: \d+)?$/ }).click();
      await expect(page.getByRole('combobox', { name: `${other} 분류`, exact: true })).toHaveValue(
        '교통',
      );

      const rows = await read(),
        saved = rows.find((r: any) => r.id === original.id),
        refund = rows.find((r: any) => r.refundOf === original.id);

      const category = mode === 'confirm' ? (choice === 'server' ? '식비' : '쇼핑') : '카페',
        revision = choice === 'server' ? 2 : 4,
        payerId = choice === 'local' && mode === 'people' ? me.user.id : null,
        consumerId = choice === 'server' ? me.user.id : null;

      expect(saved).toMatchObject({ category, revision, payerId, consumerId });
      expect(refund).toMatchObject({ category, payerId, consumerId });

      cases.push({ id: original.id, category, revision, payerId, consumerId });

      results.push({
        flow: `${tag}: actual native conflict resolution, further remote update protection and unrelated edit preserved`,
        passed: true,
      });
    }

  await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
  await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');

  page = await connectPage();
  page.setDefaultTimeout(30000);

  await expect(page.locator('.big-money')).toContainText('44,000');
  const db = new DatabaseSync(dbPath, { readOnly: true });

  try {
    const rows = db
      .prepare('SELECT id,owner_id,group_id,payload,revision FROM transactions')
      .all()
      .map(row => ({
        ...JSON.parse(String(row.payload)),
        id: row.id,
        ownerId: row.owner_id,
        groupId: row.group_id,
        revision: row.revision,
      }));

    expect(rows).toHaveLength(12);

    for (const c of cases) {
      expect(rows.find(r => r.id === c.id)).toMatchObject({
        ...c,
        ownerId: me.user.id,
        groupId: group,
      });
      expect(rows.find(r => r.refundOf === c.id)).toMatchObject({
        refundOf: c.id,
        kind: 'refund',
        amount: 1000,
        ownerId: me.user.id,
        groupId: group,
      });
    }

    // Refund category/people inherit the original at read time (asserted via API above), not by rewriting historical refund payloads.
    expect(rows.reduce((sum, r) => sum + (r.kind === 'refund' ? -r.amount : r.amount), 0)).toBe(
      44000,
    );
  } finally {
    db.close();
  }

  await verifyRecordedWebBuildEvidence(webBuildEvidence);

  results.push({
    flow: 'force-stop/relaunch net 44000, independent SQLite 12 exact rows/refund links and current source match',
    passed: true,
  });
} catch (error) {
  results.push({
    flow: 'Android transaction conflict test',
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
