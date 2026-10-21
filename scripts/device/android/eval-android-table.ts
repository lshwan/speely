import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';
import { utils, write } from 'xlsx';
import { decodeWorkbookText } from '../../../domain/extraction/workbook-text';
import { _android, expect, type AndroidDevice, type AndroidSelector } from '@playwright/test';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { androidTestDevice } from './android-test-device';

if (!process.env.TYPESAFE_API_KEY)
  throw new Error(
    'TYPESAFE_API_KEY is required: column suggestions and categories come from Jev through the isolated API',
  );

const exec = promisify(execFile);

const adb = '/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';

const serial = 'emulator-5556';

const adbTimeout = Number(process.env.SPEELY_ADB_TIMEOUT_MS ?? 60000);

if (!Number.isInteger(adbTimeout) || adbTimeout < 1000 || adbTimeout > 60000)
  throw new Error('ADB timeout must be 1000..60000 ms');

const tableBatch = process.env.SPEELY_ANDROID_TABLE_BATCH === '1';

const bulkIssuerEdits = process.env.SPEELY_ANDROID_BULK_ISSUER === '1';

if (bulkIssuerEdits && !tableBatch)
  throw new Error('Bulk issuer verification requires the two-row batch suite');

const tableDraft = process.env.SPEELY_ANDROID_TABLE_DRAFT === '1';

if (tableBatch && (tableDraft || process.env.SPEELY_ANDROID_TABLE_CANCEL === '1'))
  throw new Error('Run batch suite separately');

if (tableDraft && process.env.SPEELY_ANDROID_TABLE_CANCEL === '1')
  throw new Error('Run draft and cancellation suites separately');

const transactionRow = tableDraft || tableBatch ? 102 : 2;

const expectedCount = tableBatch ? 2 : 1,
  expectedTotal = tableBatch ? 6201 : 3000;

const reportPath = process.env.SPEELY_ANDROID_TABLE_REPORT ?? 'reports/android-table-eval.json';

const runAdb = (...args: string[]) => exec(adb, ['-s', serial, ...args], { timeout: adbTimeout });

await mkdir('.cache', { recursive: true });

await mkdir('reports', { recursive: true });

const dbPath = `.cache/android-table-${Date.now()}.sqlite`;

let device: AndroidDevice | undefined;

let testedDevice: Awaited<ReturnType<typeof androidTestDevice>> | undefined;

const connectedPids: string[] = [];

const results: { flow: string; passed: boolean; error?: string; commandTimedOut?: boolean }[] = [];

let webBuildEvidence: unknown;

let expectedSource = '',
  proposalNotice = '',
  fixtureSha = '';

let port: string | undefined;

let connectionTimedOut = false;

const fixtureName = `speely-synthetic-${Date.now()}.xlsx`;

const fixturePath = `.cache/${fixtureName}`,
  remoteFixture = `/sdcard/Download/${fixtureName}`;

const date = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date());

let fixturePushed = false;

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

  for (let i = 0; i < 120; i++) {
    if (
      (
        await runAdb('shell', 'getprop', 'sys.boot_completed').catch(() => ({ stdout: '' }))
      ).stdout.trim() === '1'
    )
      break;
    if (i === 119) throw new Error('Emulator boot timeout');
    await new Promise(r => setTimeout(r, 1000));
  }

  testedDevice = await androidTestDevice(runAdb);

  const workbook = utils.book_new();
  utils.book_append_sheet(
    workbook,
    utils.aoa_to_sheet([
      ['가맹점', '결제원금', '이용일', '이용금액'],
      ...(tableDraft ? Array.from({ length: 100 }, () => [null, null, null, null]) : []),
      ...(tableBatch
        ? Array.from({ length: 102 }, (_, index) => ['다정 커피전문점', 1000, date, 3000 + index])
        : [['다정 커피전문점', 1000, date, 3000]]),
      ['합계', 1000, null, 3000],
    ]),
    '내역',
  );

  const bytes = write(workbook, { type: 'buffer', bookType: 'xlsx' });
  await writeFile(fixturePath, bytes);

  fixtureSha = createHash('sha256').update(bytes).digest('hex');
  expectedSource = decodeWorkbookText(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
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

  console.log('Building Android table test app', testedDevice);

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

  await page.getByLabel('이름', { exact: true }).fill('Android Table Tester');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`android-table-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByRole('button', { name: '내 가계부 만들기' }).click();
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

  const tap = async (selector: AndroidSelector) => {
    console.log('Selecting system picker item', JSON.stringify(selector));
    await device!.wait(selector);

    let previous = '',
      stable = 0;

    for (let attempt = 0; attempt < 20; attempt++) {
      const bounds = JSON.stringify((await device!.info(selector)).bounds);

      stable = bounds === previous ? stable + 1 : 0;
      previous = bounds;

      if (stable >= 2) break;
      if (attempt === 19) throw new Error('System picker item did not stabilize');
      await new Promise(resolve => setTimeout(resolve, 250));
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const target = await device!.info(selector);
        console.log('Stable picker bounds', target.bounds);

        await device!.input.tap({
          x: Math.round(target.bounds.x + target.bounds.width / 2),
          y: Math.round(target.bounds.y + target.bounds.height / 2),
        });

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
  await device!.wait({ text: 'Open from' });
  await tap({ text: 'Downloads', res: 'android:id/title' });
  await device!.wait({ text: 'Files in Downloads' });
  await tap({ text: fixtureName });
  await expect(page.getByRole('textbox', { name: '카드 사용 원문', exact: true })).toHaveValue(
    expectedSource,
    { timeout: 30000 },
  );

  results.push({
    flow: 'actual Android document picker returns synthetic XLSX with expected decoded cell text',
    passed: true,
  });

  await expect(
    page.getByRole('heading', { name: '표를 한 번 확인하고 가져오기', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Jev로 열 제안', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Jev로 열 제안', exact: true })).toBeEnabled({
    timeout: 300000,
  });
  proposalNotice = await page
    .getByRole('region', { name: '표 구조 확인', exact: true })
    .getByRole('status')
    .filter({ hasText: /열을 제안했어요|거래 열을 제안하지 못했어요|열 제안을 확인하지 못했어요/ })
    .innerText();
  // These messages appear only after Jev answered; an unavailable or failed request shows other text.
  expect(proposalNotice).toMatch(
    /열을 제안했어요|거래 열을 제안하지 못했어요|열 제안을 확인하지 못했어요/,
  );
  await page.getByRole('combobox', { name: '가맹점 열', exact: true }).selectOption('1');
  await page.getByRole('combobox', { name: '이용금액 열', exact: true }).selectOption('4');
  await page.getByRole('combobox', { name: '거래 날짜 열', exact: true }).selectOption('3');
  await page.getByRole('textbox', { name: '이 표의 카드사', exact: true }).fill('시험카드');
  await page
    .getByRole('combobox', { name: '선택한 행의 거래 종류', exact: true })
    .selectOption('purchase');

  if (tableBatch) {
    await page
      .getByRole('button', { name: '날짜·금액을 읽을 수 있는 앞의 100개 행 선택', exact: true })
      .click();
    await expect(page.getByLabel('102행 포함', { exact: true })).toBeDisabled();
    await page
      .getByLabel('선택·제외한 행, 이용금액, 날짜, 원화 및 거래 종류·할부개월을 확인했습니다.', {
        exact: true,
      })
      .check();
    await page
      .getByRole('combobox', { name: '다른 행 묶음 선택', exact: true })
      .selectOption('100');
    await expect(page.getByLabel('2행 포함', { exact: true })).not.toBeChecked();
    await expect(page.getByLabel('103행 포함', { exact: true })).toBeChecked();
    await expect(
      page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }),
    ).toBeDisabled();
  } else
    await page
      .getByRole('button', { name: '날짜·금액을 읽을 수 있는 행 선택', exact: true })
      .click();

  await expect(page.getByLabel(`${transactionRow}행 포함`, { exact: true })).toBeChecked();
  await expect(
    page.getByLabel(`${transactionRow + expectedCount}행 포함`, { exact: true }),
  ).toBeDisabled();
  await page
    .getByLabel('선택·제외한 행, 이용금액, 날짜, 원화 및 거래 종류·할부개월을 확인했습니다.', {
      exact: true,
    })
    .check();
  await page.screenshot({ path: 'reports/android-table-confirmed.png' });

  if (process.env.SPEELY_ANDROID_TABLE_CANCEL === '1') {
    await page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }).click();
    const status = page
      .getByRole('region', { name: '표 구조 확인', exact: true })
      .getByRole('status');
    await expect(status).toContainText('Jev 분류 제안 중', { timeout: 30000 });
    await page.getByRole('button', { name: '분류 제안 중지', exact: true }).click();
    await expect(status).toHaveText('분류 제안을 중지했어요. 선택한 내역은 유지됩니다.', {
      timeout: 30000,
    });
    await expect(page.locator('.draft')).toHaveCount(0);
    await expect(page.getByLabel(`${transactionRow}행 포함`, { exact: true })).toBeChecked();
    await expect(page.getByRole('combobox', { name: '이용금액 열', exact: true })).toHaveValue('4');
    await expect(page.getByRole('textbox', { name: '카드 사용 원문', exact: true })).toHaveValue(
      expectedSource,
    );
    await expect(
      page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }),
    ).toBeEnabled();
    const cancelledDb = new DatabaseSync(dbPath, { readOnly: true });

    try {
      expect(cancelledDb.prepare('SELECT COUNT(*) AS n FROM transactions').get()?.n).toBe(0);
    } finally {
      cancelledDb.close();
    }

    await page.screenshot({ path: 'reports/android-table-category-cancelled.png' });

    results.push({
      flow: 'actual Jev category cancellation retains selected row, mapping and raw input without preview or database writes; retry follows',
      passed: true,
    });
  }

  await page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }).click();
  await expect(page.locator('.draft')).toHaveCount(expectedCount, { timeout: 150000 });
  await expect(page.getByRole('spinbutton', { name: '금액', exact: true }).first()).toHaveValue(
    tableBatch ? '3100' : '3000',
  );

  for (const draft of await page.locator('.draft').all())
    await expect(draft.getByRole('combobox', { name: '카테고리', exact: true })).toHaveValue(
      '카페',
    );

  results.push({
    flow: 'actual Jev column suggestion answers before explicit user correction; Jev categories fill the preview',
    passed: true,
  });

  if (bulkIssuerEdits) {
    const input = page.getByLabel('적용할 카드사', { exact: true });
    const apply = page.getByRole('button', { name: '미리보기 2건의 카드사 변경', exact: true });

    await expect(apply).toBeDisabled();
    await input.fill('하나카드');

    const cards = page.locator('.draft').getByLabel('카드사', { exact: true });
    await expect(cards).toHaveCount(2);
    for (const card of await cards.all()) await expect(card).toHaveValue('시험카드');
    await apply.click();
    for (const card of await cards.all()) await expect(card).toHaveValue('하나카드');
    await cards.nth(1).fill('우리카드');

    await expect(cards.nth(0)).toHaveValue('하나카드');
    await expect(cards.nth(1)).toHaveValue('우리카드');

    await expect(page.getByRole('textbox', { name: '카드 사용 원문', exact: true })).toHaveValue(
      expectedSource,
    );

    await input.scrollIntoViewIfNeeded();
    await page.screenshot({ path: 'reports/android-bulk-issuer-preview.png' });

    results.push({
      flow: 'explicit bulk issuer edit and individual override preserve raw input before registration',
      passed: true,
    });
  }

  if (tableDraft) {
    await page.getByRole('button', { name: '원문과 확인 내역 보관', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('암호화해 보관했어요');
    await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
    await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');

    page = await connectPage();
    page.setDefaultTimeout(30000);

    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
    await page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }).click();
    await expect(page.getByRole('textbox', { name: '카드 사용 원문', exact: true })).toHaveValue(
      expectedSource,
    );
    await expect(page.locator('.draft')).toHaveCount(1);
    await expect(page.getByRole('spinbutton', { name: '금액', exact: true }).first()).toHaveValue(
      tableBatch ? '3100' : '3000',
    );

    for (const draft of await page.locator('.draft').all())
      await expect(draft.getByRole('combobox', { name: '카테고리', exact: true })).toHaveValue(
        '카페',
      );

    results.push({
      flow: 'native encrypted draft beyond source row 100 restores raw text and one 3000 cafe transaction after process restart',
      passed: true,
    });
  }

  await page
    .getByRole('button', { name: `확인한 내역 ${expectedCount}건 등록`, exact: true })
    .click();

  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.big-money')).toContainText(expectedTotal.toLocaleString('en-US'));

  await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
  await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');

  page = await connectPage();
  page.setDefaultTimeout(30000);

  await expect(page.locator('.big-money')).toContainText(expectedTotal.toLocaleString('en-US'));

  if (tableDraft) {
    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
    await expect(
      page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
  }

  await page.screenshot({ path: 'reports/android-table-restored.png' });
  const db = new DatabaseSync(dbPath, { readOnly: true });

  try {
    const rows = db
      .prepare('SELECT payload FROM transactions')
      .all()
      .map(row => JSON.parse(String(row.payload)));

    expect(rows).toHaveLength(expectedCount);
    rows.sort((a, b) => a.amount - b.amount);
    expect(rows.reduce((sum, row) => sum + row.amount, 0)).toBe(expectedTotal);

    expect(rows[0]).toMatchObject({
      merchant: '다정 커피전문점',
      category: '카페',
      classification: 'suggested',
      amount: tableBatch ? 3100 : 3000,
      date,
      kind: 'purchase',
      currency: 'KRW',
      source: 'file',
      issuer: bulkIssuerEdits ? '하나카드' : '시험카드',
    });

    if (bulkIssuerEdits) expect(rows[1].issuer).toBe('우리카드');

    for (const row of rows) {
      expect(row.raw).toBeUndefined();
      expect(row.sourceExcerpt).toBeUndefined();
      expect(row.merchant).toBe('다정 커피전문점');
      expect(row.category).toBe('카페');
      expect(row.date).toBe(date);
    }
  } finally {
    db.close();
  }

  await verifyRecordedWebBuildEvidence(webBuildEvidence);
  expect(new Set(connectedPids).size).toBe(tableDraft ? 3 : 2);

  results.push({
    flow: `actual API SQLite and app restart retain ${expectedCount} original-amount file transactions totaling ${expectedTotal}`,
    passed: true,
  });
} catch (error) {
  results.push({
    flow: 'Android table test',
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
        bulkIssuerEdits,
        tableBatch,
        expectedCount,
        expectedTotal,
        tableDraft,
        transactionRow,
        proposalNotice,
        webBuildEvidence,
        serverPid: server.pid,
        createdAt: new Date().toISOString(),
        dbPath,
        deviceConnected: !!device,
        provenance:
          'synthetic XLSX; actual Android system picker, Jev column suggestion and categories through the isolated API plus explicit user correction, API and SQLite for passed stages; not autonomous extraction, physical device or issuer qualification',
        fixture: {
          name: fixtureName,
          date,
          sha256: fixtureSha,
          sourceTextSha256: createHash('sha256').update(expectedSource).digest('hex'),
        },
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
