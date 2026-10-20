import { _android, expect, type AndroidDevice, type AndroidSelector } from '@playwright/test';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { androidTestDevice } from './android-test-device';

if (!process.env.TYPESAFE_API_KEY)
  throw new Error(
    'TYPESAFE_API_KEY is required: the CSV is read with Jev through the isolated API',
  );

const exec = promisify(execFile);

const adb = '/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';

const serial = 'emulator-5556';

const adbTimeout = Number(process.env.SPEELY_ADB_TIMEOUT_MS ?? 60000);

if (!Number.isInteger(adbTimeout) || adbTimeout < 1000 || adbTimeout > 60000)
  throw new Error('ADB timeout must be 1000..60000 ms');

const reportPath =
  process.env.SPEELY_ANDROID_IMPORT_DRAFT_REPORT ?? 'reports/android-import-draft-eval.json';

const runAdb = (...args: string[]) => exec(adb, ['-s', serial, ...args], { timeout: adbTimeout });

await mkdir('.cache', { recursive: true });

await mkdir('reports', { recursive: true });

const dbPath = `.cache/android-import-draft-${Date.now()}.sqlite`;

let device: AndroidDevice | undefined;

let testedDevice: Awaited<ReturnType<typeof androidTestDevice>> | undefined;

const connectedPids: string[] = [];

const results: { flow: string; passed: boolean; error?: string; commandTimedOut?: boolean }[] = [];

let port: string | undefined;

let connectionTimedOut = false;

const fixtureName = `speely-synthetic-${Date.now()}.csv`;

const fixturePath = `.cache/${fixtureName}`,
  remoteFixture = `/sdcard/Download/${fixtureName}`;

const date = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date());

const raw = `카드사,가맹점,금액,날짜,시간,구분,할부,통화\n삼성카드,테스트식당,"9,000원",${date},12:30,승인,일시불,KRW\n삼성카드,다정카페,"5,000원",${date},10:20,승인,일시불,KRW`;

let fixturePushed = false;

const sourceSentElsewhere: string[] = [];

const sourceMarkers = raw.split('\n').map(line => line.split('"')[0]);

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
  await writeFile(fixturePath, raw);
  fixturePushed = true;

  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      await runAdb('push', fixturePath, remoteFixture);
      break;
    } catch (error) {
      if (attempt === 9) throw error;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }

  console.log('Building Android CSV test app', testedDevice);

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

        const connected = await (
          await device!.webView({ socketName: `webview_devtools_remote_${pid}` })
        ).page();

        // The CSV may leave the device only to be read by Jev; any other request carrying its header or a row is a leak.
        connected.on('request', request => {
          const path = new URL(request.url()).pathname;
          if (
            path !== '/api/extraction/read' &&
            sourceMarkers.some(marker => request.postData()?.includes(marker))
          )
            sourceSentElsewhere.push(path);
        });

        return connected;
      })(),
    );

  let page = await connectPage();
  page.setDefaultTimeout(30000);

  await page.getByLabel('이름', { exact: true }).fill('Android CSV Tester');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`android-import-draft-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByRole('button', { name: '내 가계부 만들기' }).click();
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

  const tap = async (selector: AndroidSelector) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await device!.tap(selector);
        return;
      } catch (error) {
        if (attempt === 2 || !String(error).includes('StaleObjectException')) throw error;
        await new Promise(resolve => setTimeout(resolve, 300));
      }
    }
  };

  await page.getByLabel('내역 파일', { exact: true }).click();
  console.log('Android system file picker opened');
  await tap({ desc: 'Show roots' });
  await tap({ text: 'Downloads' });
  await tap({ text: fixtureName });
  await expect(page.getByRole('textbox', { name: '카드 사용 원문', exact: true })).toHaveValue(raw);
  results.push({
    flow: 'actual Android document picker returns synthetic CSV without text changes',
    passed: true,
  });
  await page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();
  await expect(page.locator('.drafts').or(page.getByRole('dialog').getByRole('alert'))).toBeVisible(
    { timeout: 300000 },
  );
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.draft')).toHaveCount(2);
  await expect(page.getByRole('textbox', { name: '가맹점', exact: true }).nth(0)).toHaveValue(
    '테스트식당',
  );
  await expect(page.getByRole('spinbutton', { name: '금액', exact: true }).nth(0)).toHaveValue(
    '9000',
  );
  await expect(page.getByRole('textbox', { name: '가맹점', exact: true }).nth(1)).toHaveValue(
    '다정카페',
  );
  await expect(page.getByRole('spinbutton', { name: '금액', exact: true }).nth(1)).toHaveValue(
    '5000',
  );
  results.push({
    flow: 'actual Jev read through the isolated API extracts two exact purchases',
    passed: true,
  });
  await page.getByRole('spinbutton', { name: '금액', exact: true }).nth(0).fill('9100');
  await page.getByRole('button', { name: '원문과 확인 내역 보관', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('암호화해 보관했어요');
  await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
  await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');

  page = await connectPage();
  page.setDefaultTimeout(30000);

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '카드 사용 원문', exact: true })).toHaveValue(raw);
  await expect(page.locator('.draft')).toHaveCount(2);
  await expect(page.getByRole('spinbutton', { name: '금액', exact: true }).nth(0)).toHaveValue(
    '9100',
  );
  await expect(page.getByRole('spinbutton', { name: '금액', exact: true }).nth(1)).toHaveValue(
    '5000',
  );
  results.push({
    flow: 'actual process restart restores raw CSV and edited 9100/5000 review',
    passed: true,
  });
  await page.getByRole('button', { name: '확인한 내역 2건 등록', exact: true }).click();

  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.big-money')).toContainText('14,100');

  await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
  await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');

  page = await connectPage();
  page.setDefaultTimeout(30000);

  await expect(page.locator('.big-money')).toContainText('14,100');
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await expect(
    page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
  await page.screenshot({ path: 'reports/android-import-draft-restored.png' });
  expect(sourceSentElsewhere).toEqual([]);
  results.push({ flow: 'the CSV left the device only in Jev read requests', passed: true });
  const db = new DatabaseSync(dbPath, { readOnly: true });

  try {
    const rows = db
      .prepare('SELECT payload FROM transactions')
      .all()
      .map(row => JSON.parse(String(row.payload)));
    expect(rows).toHaveLength(2);

    for (const [merchant, amount, time] of [
      ['테스트식당', 9100, '12:30'],
      ['다정카페', 5000, '10:20'],
    ]) {
      const row = rows.find(row => row.merchant === merchant);

      expect(row).toMatchObject({
        merchant,
        amount,
        time,
        date,
        kind: 'purchase',
        currency: 'KRW',
        source: 'file',
        payerId: null,
        consumerId: null,
      });

      expect(row.raw).toBeUndefined();
      expect(row.sourceExcerpt).toBeUndefined();
    }
  } finally {
    db.close();
  }

  results.push({
    flow: 'actual API SQLite and app restart retain two exact file transactions totaling 14100',
    passed: true,
  });
} catch (error) {
  results.push({
    flow: 'Android CSV test',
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
          'synthetic CSV; actual Android system picker, Jev read through the isolated API, API and SQLite for passed stages; not physical device or issuer qualification',
        fixture: {
          name: fixtureName,
          date,
          sha256: createHash('sha256').update(raw).digest('hex'),
        },
        sourceSentElsewhere,
        testedDevice,
        connectedPids,
        results,
      },
      null,
      2,
    ) + '\n',
  );

  // Close local services even if the device connection cleanup fails.
  try {
    if (fixturePushed) await runAdb('shell', 'rm', '-f', remoteFixture).catch(() => {});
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
process.exit(connectionTimedOut ? 1 : Number(process.exitCode ?? 0));
