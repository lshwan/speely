import { androidTestDevice } from './android-test-device';
import { androidCurrentPage } from './android-current-page';
import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';
import { _android, expect, type AndroidDevice } from '@playwright/test';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { Store } from '../../../server/store';

const exec = promisify(execFile);

const adb = '/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';

const serial = 'emulator-5556';

const adbTimeout = Number(process.env.SPEELY_ADB_TIMEOUT_MS ?? 60000);

if (!Number.isInteger(adbTimeout) || adbTimeout < 1000 || adbTimeout > 60000)
  throw new Error('ADB timeout must be 1000..60000 ms');

const remoteErasure = process.env.SPEELY_ANDROID_DELETION_CASE === 'remote';

const reportPath =
  process.env.SPEELY_ANDROID_DELETION_REPORT ??
  (remoteErasure
    ? 'reports/android-remote-erasure-eval.json'
    : 'reports/android-deletion-eval.json');

let deviceErasureHashes: string[] = [];

let remoteDeletion: { loginStatus: number; deleteStatus: number } | undefined;

const runAdb = (...args: string[]) => exec(adb, ['-s', serial, ...args], { timeout: adbTimeout });

await mkdir('.cache', { recursive: true });

await mkdir('reports', { recursive: true });

const dbPath = `.cache/android-deletion-${Date.now()}.sqlite`;

let device: AndroidDevice | undefined;

let store: Store | undefined;

const results: { flow: string; passed: boolean; error?: string; commandTimedOut?: boolean }[] = [];

let port: string | undefined;

let testedDevice: unknown;
let webBuildEvidence: unknown;

const pids: string[] = [];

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
  console.log('Building Android deletion test app', testedDevice);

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

  device = (await _android.devices()).find(d => d.serial() === serial);
  if (!device) throw new Error('Isolated emulator unavailable');

  const connect = async () => {
    const page = await androidCurrentPage(device!, () =>
      runAdb('shell', 'pidof', 'app.speely.diary'),
    );
    page.setDefaultTimeout(30000);
    pids.push((await runAdb('shell', 'pidof', 'app.speely.diary')).stdout.trim());
    return page;
  };

  let page = await connect();
  const email = `android-delete-${crypto.randomUUID()}@example.test`;
  await page.getByLabel('이름', { exact: true }).fill('Android Deletion Tester');

  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');

  await page.getByRole('button', { name: '내 가계부 만들기', exact: true }).click();
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();

  store = await Store.openSqlite(dbPath);

  const user = String(
      (await store.db.prepare('SELECT id FROM users WHERE email=?').get(email))!.id,
    ),
    group = String((await store.groups(user))[0].id);

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();

  await page.getByLabel('어디에서', { exact: true }).fill('ANDROID DELETE PURCHASE');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('Samsung');
  await page.getByLabel('금액', { exact: true }).fill('6500');

  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.locator('.big-money')).toContainText('6,500');

  expect(await store.transactions(user, group)).toHaveLength(1);
  expect((await store.transactions(user, group))[0].amount).toBe(6500);

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();

  await page.getByLabel('어디에서', { exact: true }).fill('ANDROID DELETE DRAFT');
  await page.getByRole('button', { name: '작성 중인 기록 보관', exact: true }).click();

  await expect(page.getByText('이 기기에 초안을 보관했어요.', { exact: false })).toBeVisible();

  await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
  await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');
  page = await connect();

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByRole('button', { name: '보관한 초안 이어 쓰기', exact: true }).click();
  await expect(page.getByLabel('어디에서', { exact: true })).toHaveValue('ANDROID DELETE DRAFT');
  await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();

  await runAdb('shell', 'pm', 'grant', 'app.speely.diary', 'android.permission.RECEIVE_SMS');
  await page
    .getByRole('button', { name: /^(설정|설정 열기)$/ })
    .filter({ visible: true })
    .click();

  await page.getByRole('checkbox', { name: '새 결제 알림 모으기', exact: true }).check();
  await page
    .getByRole('checkbox', { name: '앱을 보고 있을 때 자동으로 읽기', exact: true })
    .uncheck();

  await page.getByLabel('카드 문자 발신 번호 (쉼표로 구분)', { exact: true }).fill('15881234');
  await page.getByRole('button', { name: '수집 설정 저장', exact: true }).click();
  await expect(page.getByRole('button', { name: '수집 설정 저장', exact: true })).toBeEnabled();

  await runAdb(
    'emu',
    'sms',
    'send',
    '15881234',
    '삼성카드 승인 9000원 SPEELYDELETEINBOX 2026-09-09 12:30',
  );

  await expect(async () => {
    await page.getByRole('button', { name: '새로고침', exact: true }).click();
    await expect(
      page.getByRole('button', { name: '읽고 확인', exact: true }).first(),
    ).toBeVisible();
  }).toPass({ timeout: 30000 });

  const encrypted = (
    await runAdb(
      'shell',
      'run-as',
      'app.speely.diary',
      'cat',
      'shared_prefs/speely_private_capture.xml',
    )
  ).stdout;
  expect(encrypted).toContain('queue');
  expect(encrypted).not.toContain('SPEELYDELETEINBOX');

  results.push({
    flow: 'native purchase saved; encrypted draft restored after process restart; actual emulator SMS collected into encrypted inbox',
    passed: true,
  });

  // Remove this emulator's API tunnel; the host API remains alive for other tests.
  await runAdb('reverse', '--remove', `tcp:${port}`);
  expect((await runAdb('reverse', '--list')).stdout).not.toContain(`tcp:${port}`);

  const reachable = await page.evaluate(async url => {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
      return r.ok;
    } catch {
      return false;
    }
  }, `${origin}/api/health`);

  expect(reachable).toBe(false);
  await page.getByRole('button', { name: '새 알림 수집 즉시 중지', exact: true }).click();
  await expect(
    page.getByRole('checkbox', { name: '새 결제 알림 모으기', exact: true }),
  ).not.toBeChecked();
  expect(
    (
      await runAdb(
        'shell',
        'run-as',
        'app.speely.diary',
        'cat',
        'shared_prefs/speely_capture_config.xml',
      )
    ).stdout,
  ).toContain('name="enabled" value="false"');
  expect(
    (
      await runAdb(
        'shell',
        'run-as',
        'app.speely.diary',
        'cat',
        'shared_prefs/speely_private_capture.xml',
      )
    ).stdout,
  ).toBe(encrypted);
  await page.screenshot({ path: 'reports/android-capture-offline-stop.png' });
  await runAdb('reverse', `tcp:${port}`, `tcp:${port}`);
  await page.getByRole('checkbox', { name: '새 결제 알림 모으기', exact: true }).check();
  await page.getByRole('button', { name: '수집 설정 저장', exact: true }).click();
  await expect(page.getByRole('button', { name: '수집 설정 저장', exact: true })).toBeEnabled();
  expect(
    (
      await runAdb(
        'shell',
        'run-as',
        'app.speely.diary',
        'cat',
        'shared_prefs/speely_capture_config.xml',
      )
    ).stdout,
  ).toContain('name="enabled" value="true"');
  expect(
    (
      await runAdb(
        'shell',
        'run-as',
        'app.speely.diary',
        'cat',
        'shared_prefs/speely_private_capture.xml',
      )
    ).stdout,
  ).toBe(encrypted);

  results.push({
    flow: 'unreachable API: immediate stop disables active capture and preserves encrypted inbox; reconnect and authenticated enable preserve inbox',
    passed: true,
  });

  // Revoke only the isolated test session: expiry/revocation must not erase data.
  await store.db.prepare('DELETE FROM sessions WHERE user_id=?').run(user);

  await expect(async () => {
    const paused = (
      await runAdb(
        'shell',
        'run-as',
        'app.speely.diary',
        'cat',
        'shared_prefs/speely_capture_config.xml',
      )
    ).stdout;
    expect(paused).toContain('name="enabled" value="false"');
    expect(paused).toContain('name="autoRead" value="false"');
  }).toPass({ timeout: 30000 });

  expect(
    (
      await runAdb(
        'shell',
        'run-as',
        'app.speely.diary',
        'cat',
        'shared_prefs/speely_private_capture.xml',
      )
    ).stdout,
  ).toBe(encrypted);
  expect(await store.transactions(user, group)).toHaveLength(1);
  await expect(
    page.getByText('로그인 상태가 바뀌어 새 알림 수집을 멈췄어요.', { exact: false }),
  ).toBeVisible();
  await page.getByRole('checkbox', { name: '새 결제 알림 모으기', exact: true }).check();
  await page.getByRole('button', { name: '수집 설정 저장', exact: true }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: /로그인이 (만료되었습니다|필요합니다)/ }),
  ).toBeVisible();
  expect(
    (
      await runAdb(
        'shell',
        'run-as',
        'app.speely.diary',
        'cat',
        'shared_prefs/speely_capture_config.xml',
      )
    ).stdout,
  ).toContain('name="enabled" value="false"');
  expect(
    (
      await runAdb(
        'shell',
        'run-as',
        'app.speely.diary',
        'cat',
        'shared_prefs/speely_private_capture.xml',
      )
    ).stdout,
  ).toBe(encrypted);
  await page.getByRole('button', { name: '새 알림 수집 즉시 중지', exact: true }).click();
  await expect(
    page.getByRole('checkbox', { name: '새 결제 알림 모으기', exact: true }),
  ).not.toBeChecked();

  await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
  await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');
  page = await connect();

  await page.getByRole('button', { name: '이미 계정이 있나요? 로그인', exact: true }).click();
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByRole('button', { name: '로그인', exact: true }).click();

  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByRole('button', { name: '보관한 초안 이어 쓰기', exact: true }).click();
  await expect(page.getByLabel('어디에서', { exact: true })).toHaveValue('ANDROID DELETE DRAFT');
  await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();

  await page
    .getByRole('button', { name: /^(설정|설정 열기)$/ })
    .filter({ visible: true })
    .click();

  results.push({
    flow: 'actual session revocation suspends capture; settings cannot reactivate it; immediate stop preserves inbox; purchase and draft recover after login',
    passed: true,
  });

  await expect
    .poll(() =>
      store!.db.prepare('SELECT token_hash FROM device_erasure_keys WHERE user_id=?').all(user),
    )
    .toHaveLength(1);
  deviceErasureHashes = (
    await store.db.prepare('SELECT token_hash FROM device_erasure_keys WHERE user_id=?').all(user)
  ).map(row => String(row.token_hash));

  if (remoteErasure) {
    // Reactivate collection so remote deletion must stop a live collector.
    await page.getByRole('checkbox', { name: '새 결제 알림 모으기', exact: true }).check();
    await page.getByRole('button', { name: '수집 설정 저장', exact: true }).click();
    await expect(page.getByRole('button', { name: '수집 설정 저장', exact: true })).toBeEnabled();
    expect(
      (
        await runAdb(
          'shell',
          'run-as',
          'app.speely.diary',
          'cat',
          'shared_prefs/speely_capture_config.xml',
        )
      ).stdout,
    ).toContain('name="enabled" value="true"');

    const login = await fetch(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { Origin: 'https://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'test-password-123!' }),
    });

    expect(login.status).toBe(200);
    const auth = await login.json();

    const remoteCookie = login.headers
      .getSetCookie()
      .map(value => value.split(';')[0])
      .join('; ');

    const removed = await fetch(`${origin}/api/account/delete`, {
      method: 'POST',
      headers: {
        Origin: 'https://localhost',
        'Content-Type': 'application/json',
        Cookie: remoteCookie,
        'x-csrf-token': auth.csrf,
      },
      body: JSON.stringify({
        currentPassword: 'test-password-123!',
        confirmation: '계정과 데이터 삭제',
      }),
    });

    remoteDeletion = { loginStatus: login.status, deleteStatus: removed.status };
    expect(removed.status).toBe(200);

    // No injected foreground/check event: observe the app's real periodic lookup.
    await expect(page.getByRole('button', { name: '내 가계부 만들기', exact: true })).toBeVisible({
      timeout: 75000,
    });

    const remaining = await page.evaluate(async owner => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('speely-manual-drafts', 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });

      try {
        return await new Promise<number>((resolve, reject) => {
          const request = db.transaction('drafts').objectStore('drafts').getAll();
          request.onsuccess = () =>
            resolve(
              request.result.filter((row: { ownerId: string }) => row.ownerId === owner).length,
            );
          request.onerror = () => reject(request.error);
        });
      } finally {
        db.close();
      }
    }, user);

    expect(remaining).toBe(0);
  } else {
    const panel = page.getByRole('region', { name: '계정 탈퇴' });
    await panel.getByRole('button', { name: '탈퇴 전 삭제 내용 확인', exact: true }).click();
    await panel.getByLabel('탈퇴 확인 비밀번호').fill('test-password-123!');
    await panel.getByRole('checkbox').check();
    await panel.getByRole('button', { name: '계정과 데이터 삭제', exact: true }).click();

    await expect(page.getByRole('button', { name: '내 가계부 만들기', exact: true })).toBeVisible();
  }

  for (const table of ['users', 'sessions', 'transactions', 'members', 'groups'])
    expect((await store.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get())?.n).toBe(0);

  const config = (
    await runAdb(
      'shell',
      'run-as',
      'app.speely.diary',
      'cat',
      'shared_prefs/speely_capture_config.xml',
    )
  ).stdout;

  expect(config).toContain('name="enabled" value="false"');
  expect(config).toContain('name="autoRead" value="false"');
  expect(config).not.toContain('15881234');

  expect(
    (
      await runAdb(
        'shell',
        'run-as',
        'app.speely.diary',
        'cat',
        'shared_prefs/speely_private_capture.xml',
      )
    ).stdout,
  ).not.toContain('name="queue"');

  await runAdb('shell', 'am', 'force-stop', 'app.speely.diary');
  await runAdb('shell', 'am', 'start', '-n', 'app.speely.diary/.MainActivity');
  page = await connect();

  await expect(page.getByRole('button', { name: '내 가계부 만들기', exact: true })).toBeVisible();
  await runAdb(
    'emu',
    'sms',
    'send',
    '15881234',
    '삼성카드 승인 9000원 AFTERDELETE 2026-09-09 12:31',
  );

  await page.getByRole('button', { name: '이미 계정이 있나요? 로그인', exact: true }).click();
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.getByText('이메일 또는 비밀번호를 확인하세요.', { exact: true })).toBeVisible();

  expect(
    (
      await runAdb(
        'shell',
        'run-as',
        'app.speely.diary',
        'cat',
        'shared_prefs/speely_private_capture.xml',
      )
    ).stdout,
  ).not.toContain('name="queue"');
  expect(new Set(pids).size).toBe(4);

  await page.screenshot({
    path: remoteErasure ? 'reports/android-remote-erasure.png' : 'reports/android-deletion.png',
  });

  results.push({
    flow:
      (remoteErasure ? 'Remote session deletion confirmed by native periodic lookup; ' : '') +
      'account and purchase deleted; capture disabled and inbox erased; restart rejects old login and later SMS is not retained',
    passed: true,
  });
} catch (error) {
  if (device)
    try {
      const failed = await androidCurrentPage(device, () =>
        runAdb('shell', 'pidof', 'app.speely.diary'),
      );
      await failed.screenshot({ path: 'reports/android-deletion-failure.png' });
    } catch {
      /* Preserve the original failure. */
    }

  results.push({ flow: 'Android deletion', passed: false, error: String(error) });
  process.exitCode = 1;
} finally {
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        case: remoteErasure ? 'remote' : 'local',
        deviceErasureHashes,
        remoteDeletion,
        dbPath,
        testedDevice,
        webBuildEvidence,
        pids,
        results,
        provenance:
          'Dedicated Android emulator; actual native app, SMS broadcast, encrypted preferences and isolated API/SQLite. No LLM inference or physical device.',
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
