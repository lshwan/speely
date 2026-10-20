import { dismissAndroidKeyboard } from './android-keyboard';
import { androidTestDevice } from './android-test-device';
import { _android, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { seoulDate } from '../../../domain/ledger';

const adb = '/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';

const run = (...args: string[]) =>
  execFileSync(adb, ['-s', 'emulator-5556', ...args], { encoding: 'utf8' });

const environment = await androidTestDevice(async (...args) => ({ stdout: run(...args) }));

const device = (await _android.devices()).find(d => d.serial() === 'emulator-5556');

if (!device) throw new Error('Isolated emulator unavailable');

const page = await (await device.webView({ pkg: 'app.speely.diary' })).page();

page.setDefaultTimeout(20000);

const results: { flow: string; passed: boolean; error?: string; elapsedMs?: number }[] = [];

const marker = 'AUTOCAPTURECAFE';

try {
  await expect(
    page
      .getByLabel('이름', { exact: true })
      .or(page.getByRole('button', { name: /^(설정|설정 열기)$/ })),
  ).toBeVisible();

  if (await page.getByRole('button', { name: /^(설정|설정 열기)$/ }).isVisible()) {
    await page.getByRole('button', { name: /^(설정|설정 열기)$/ }).click();
    await page.getByRole('button', { name: '이 계정에서 로그아웃', exact: true }).last().click();
  }

  await page.getByLabel('이름', { exact: true }).fill('자동읽기테스터');
  await page.getByLabel('이메일', { exact: true }).fill(`auto-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('auto-password-123!');
  await dismissAndroidKeyboard(run);
  await page.getByRole('button', { name: '내 가계부 만들기' }).click();
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
  run('shell', 'pm', 'grant', 'app.speely.diary', 'android.permission.RECEIVE_SMS');
  run('logcat', '-c');
  await page.getByRole('button', { name: /^(설정|설정 열기)$/ }).click();
  await page.getByRole('checkbox', { name: '새 결제 알림 모으기', exact: true }).check();
  await page
    .getByRole('checkbox', { name: '앱을 보고 있을 때 자동으로 읽기', exact: true })
    .check();
  await page
    .getByRole('textbox', { name: '카드 문자 발신 번호 (쉼표로 구분)', exact: true })
    .fill('15881234');
  await dismissAndroidKeyboard(run);
  await page.getByRole('button', { name: '수집 설정 저장', exact: true }).click();
  await expect(page.getByRole('button', { name: '수집 설정 저장', exact: true })).toBeEnabled();
  // Incoming extraction refresh must not overwrite an unsaved source setting.
  await page
    .getByRole('textbox', { name: '카드 문자 발신 번호 (쉼표로 구분)', exact: true })
    .fill('15881234, 15990000');
  await dismissAndroidKeyboard(run);
  run(
    'emu',
    'sms',
    'send',
    '15881234',
    `삼성카드 승인 9,000원 KRW ${marker} ${seoulDate(new Date())} 12:30 일시불`,
  );
  // No read-button click: the foreground reader must read with Jev on its own.
  await expect(page.getByRole('button', { name: '읽은 결과 확인', exact: true })).toBeVisible({
    timeout: 240000,
  });
  await expect(
    page.getByRole('textbox', { name: '카드 문자 발신 번호 (쉼표로 구분)', exact: true }),
  ).toHaveValue('15881234, 15990000');
  results.push({
    flow: 'automatic inbox refresh preserves unsaved collection settings',
    passed: true,
  });
  const encrypted = run(
    'shell',
    'run-as',
    'app.speely.diary',
    'cat',
    'shared_prefs/speely_private_capture.xml',
  );
  expect(encrypted).not.toContain(marker);
  results.push({ flow: 'SMS -> automatic Jev read -> encrypted result', passed: true });
  await page.reload();
  await page.getByRole('button', { name: /^(설정|설정 열기)$/ }).click();
  const reviewStarted = Date.now();
  await page.getByRole('button', { name: '읽은 결과 확인', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '가져오기 전에 확인하세요', exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole('textbox', { name: '가맹점', exact: true })).toHaveValue(marker, {
    timeout: 30000,
  });

  results.push({
    flow: 'persisted review becomes ready after native page reload',
    passed: true,
    elapsedMs: Date.now() - reviewStarted,
  });

  await expect(page.getByRole('spinbutton', { name: '금액', exact: true })).toHaveValue('9000');
  await page.getByRole('button', { name: '확인한 내역 1건 등록', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: '소비 내역', exact: true }).click();
  await expect(page.locator('.transaction-detail strong')).toHaveText(marker);
  results.push({
    flow: 'persisted result reopens without inference, user confirms real API import',
    passed: true,
  });
  await page.getByRole('button', { name: /^(설정|설정 열기)$/ }).click();
  await expect(
    page.getByText('새 결제 알림이 도착하면 여기에 모여요.', { exact: true }),
  ).toBeVisible();
  results.push({
    flow: 'successful import acknowledges only the current owner inbox record',
    passed: true,
  });
  const pid = run('shell', 'pidof', 'app.speely.diary').trim();
  expect(run('logcat', '-d', `--pid=${pid}`)).not.toContain(marker);
  results.push({ flow: 'source marker absent from app logs', passed: true });
  await page.getByRole('button', { name: /^(설정|설정 열기)$/ }).click();
  await page.getByRole('button', { name: '이 계정에서 로그아웃', exact: true }).click();
  await expect(page.getByLabel('이름', { exact: true })).toBeVisible();
  results.push({
    flow: 'native no-argument logout succeeds and leaves authenticated UI',
    passed: true,
  });
} catch (error) {
  results.push({ flow: 'automatic capture', passed: false, error: String(error) });
  await page
    .screenshot({
      path: (process.env.SPEELY_ANDROID_AUTO_REPORT ?? 'reports/android-auto-eval.json').replace(
        /\.json$/,
        '.png',
      ),
    })
    .catch(() => {});
  process.exitCode = 1;
} finally {
  await writeFile(
    process.env.SPEELY_ANDROID_AUTO_REPORT ?? 'reports/android-auto-eval.json',
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        provenance:
          'synthetic SMS, verified dedicated Android emulator, read with Jev through the isolated API; OS permission granted by fixture',
        device: environment,
        results,
      },
      null,
      2,
    ) + '\n',
  );

  await device.close();
}

console.log(results);
