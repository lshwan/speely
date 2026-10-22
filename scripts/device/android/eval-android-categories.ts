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
  process.env.SPEELY_ANDROID_CATEGORIES_REPORT ?? 'reports/android-categories-eval.json';

const runAdb = (...args: string[]) => exec(adb, ['-s', serial, ...args], { timeout: adbTimeout });

await mkdir('.cache', { recursive: true });

await mkdir('reports', { recursive: true });

const dbPath = `.cache/android-categories-${Date.now()}.sqlite`;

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

  console.log('Building Android categories test app');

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

  const email = `android-categories-${crypto.randomUUID()}@example.test`;
  await page.getByLabel('이름', { exact: true }).fill('Android Categories Tester');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByRole('button', { name: '내 가계부 만들기' }).click();
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
  store = await Store.openSqlite(dbPath);
  const user = String(
    (await store.db.prepare('SELECT id FROM users WHERE email=?').get(email))!.id,
  );
  const group = String((await store.groups(user))[0].id);
  const spouse = crypto.randomUUID();
  await store.db
    .prepare('INSERT INTO users VALUES(?,?,?,?)')
    .run(spouse, `${spouse}@example.test`, '배우자', 'unused');
  await store.join(spouse, (await store.invite(user, group)).token);
  await page.reload();
  await expect(
    page.getByRole('heading', { name: '우리의 소비 다이어리', exact: true }),
  ).toBeVisible();
  const settings = page.getByRole('button', { name: /^(설정|설정 열기)$/ });
  await settings.click();
  await page.getByLabel('카테고리 이름', { exact: true }).fill('아이 간식');
  await page.getByRole('combobox', { name: '기본 분류', exact: true }).selectOption('식비');
  await page.getByRole('button', { name: '공통 카테고리 추가', exact: true }).click();
  await expect(page.getByLabel('아이 간식 이름', { exact: true })).toBeVisible();

  const category = (await store.groupCategories(spouse, group))[0];
  expect(category).toMatchObject({ name: '아이 간식', baseCategory: '식비' });

  await page.screenshot({ path: 'reports/android-categories-settings.png' });
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill('ANDROID CATEGORY SHOP');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill('6500');
  await page
    .getByRole('combobox', { name: '카테고리', exact: true })
    .selectOption(`group:${category.id}`);
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await store.transactions(user, group))[0]).toMatchObject({
    amount: 6500,
    category: '식비',
    groupCategoryId: category.id,
  });

  results.push({
    flow: 'native settings create shared category; native manual purchase retains category ID in actual SQLite',
    passed: true,
  });

  await page.getByLabel('아이 간식 이름', { exact: true }).fill('학교 간식');
  await page.getByRole('button', { name: '이름 저장', exact: true }).click();
  await expect(page.getByLabel('학교 간식 이름', { exact: true })).toBeVisible();
  expect((await store.groupCategories(spouse, group))[0]).toMatchObject({
    id: category.id,
    name: '학교 간식',
    revision: 2,
  });
  await page.getByRole('button', { name: '나의 다이어리', exact: true }).click();
  await expect(page.locator('.bars')).toContainText('학교 간식');
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await page
    .locator('.widget-total')
    .getByRole('button', { name: '이번 달, 우리의 소비 편집', exact: true })
    .click();
  await page
    .locator('.inspector')
    .getByRole('combobox', { name: '카테고리', exact: true })
    .selectOption(`group:${category.id}`);
  await page
    .locator('.inspector')
    .getByRole('button', { name: '꾸민 다이어리 저장', exact: true })
    .click();
  await expect(page.getByRole('status')).toContainText('저장');
  await settings.click();
  await page.getByRole('button', { name: '보관', exact: true }).click();
  await expect(page.getByRole('button', { name: '다시 사용', exact: true })).toBeVisible();
  expect((await store.groupCategories(spouse, group))[0].archived).toBe(true);

  results.push({
    flow: 'native rename/archive and saved dashboard preserve category identity; seeded second member reads same category',
    passed: true,
  });

  await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
  await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');

  page = await (await device.webView({ pkg: 'app.speely.diary' })).page();
  page.setDefaultTimeout(30000);

  await expect(page.locator('.big-money')).toContainText('6,500');
  const document = (await store.dashboards(user, group))[0].document;
  expect(
    document.widgets.find((widget: { kind: string }) => widget.kind === 'total').query
      .groupCategoryId,
  ).toBe(category.id);
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await expect(
    page.getByRole('dialog').locator(`option[value="group:${category.id}"]`),
  ).toHaveCount(0);
  await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
  await page.screenshot({ path: 'reports/android-categories.png' });
  await runAdb('shell', 'screencap', '-p', '/data/local/tmp/speely-categories.png');
  await runAdb(
    'pull',
    '/data/local/tmp/speely-categories.png',
    'reports/android-categories-screen.png',
  );

  results.push({
    flow: 'force-stop/relaunch keeps archived category query and exact 6500 total; new inputs exclude archived category',
    passed: true,
  });
} catch (error) {
  results.push({
    flow: 'Android categories test',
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
          'Android 35 emulator, actual native app/API/SQLite; synthetic manual transactions and seeded spouse membership; category UI on one Android app; no LLM inference or physical device',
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
