import { _android, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const adb = '/Users/iseunghwan/Library/Android/sdk/platform-tools/adb';

const runAdb = (...args: string[]) =>
  execFileSync(adb, ['-s', 'emulator-5556', ...args], { encoding: 'utf8' });

const device = (await _android.devices()).find(d => d.serial() === 'emulator-5556');

if (!device) throw new Error('Isolated test emulator unavailable');

const page = await (await device.webView({ pkg: 'app.speely.diary' })).page();

page.setDefaultTimeout(20000);

const appPid = runAdb('shell', 'pidof', 'app.speely.diary').trim();

const results = [];

const marker = 'SPEELYPRIVATECAFE';

try {
  // Test fixture grants OS permission; interactive permission UX is a separate check.
  runAdb('shell', 'pm', 'grant', 'app.speely.diary', 'android.permission.RECEIVE_SMS');
  runAdb('logcat', '-c');
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.getByRole('checkbox', { name: '새 결제 알림 모으기', exact: true }).check();
  await page
    .getByRole('textbox', { name: '카드 문자 발신 번호 (쉼표로 구분)', exact: true })
    .fill('15881234');
  await page.getByRole('button', { name: '수집 설정 저장', exact: true }).click();
  await expect(page.getByRole('button', { name: '수집 설정 저장', exact: true })).toBeEnabled();
  runAdb(
    'emu',
    'sms',
    'send',
    '15881234',
    `삼성카드 승인 9,000원 KRW ${marker} 2026-09-08 12:30 일시불`,
  );

  await expect(async () => {
    await page.getByRole('button', { name: '새로고침', exact: true }).click();
    await expect(
      page.getByRole('button', { name: '읽고 확인', exact: true }).first(),
    ).toBeVisible();
  }).toPass({ timeout: 20000 });

  results.push({ flow: 'Android OS SMS delivery to encrypted app inbox', passed: true });
  const stored = runAdb(
    'shell',
    'run-as',
    'app.speely.diary',
    'cat',
    'shared_prefs/speely_private_capture.xml',
  );

  expect(stored).not.toContain(marker);
  expect(stored).toContain('queue');

  results.push({ flow: 'SMS source is encrypted at rest', passed: true });
  await page.getByRole('button', { name: '읽고 확인', exact: true }).first().click();
  await page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();
  await expect(page.locator('.drafts').or(page.getByRole('dialog').getByRole('alert'))).toBeVisible(
    { timeout: 240000 },
  );
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: '가맹점', exact: true })).toHaveValue(marker);
  await expect(page.getByRole('spinbutton', { name: '금액', exact: true })).toHaveValue('9000');
  await page.getByRole('button', { name: '확인한 내역 1건 등록', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  results.push({
    flow: 'Jev reading through the API the installed app points at, user confirmation and import',
    passed: true,
  });
} catch (error) {
  results.push({
    flow: 'native capture flow',
    passed: false,
    error: String(error),
    page: await page
      .locator('body')
      .innerText()
      .catch(() => '<native process unavailable>'),
  });

  process.exitCode = 1;
} finally {
  const leaked = runAdb('logcat', '-d', `--pid=${appPid}`).includes(marker);

  results.push({ flow: 'financial source absent from app Android logs', passed: !leaked });
  if (leaked) process.exitCode = 1;

  await writeFile(
    'reports/android-capture-eval.json',
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        provenance:
          'synthetic SMS on isolated Android 35 emulator; real native capture, Jev reading through the API the installed app points at (needs TYPESAFE_API_KEY there)',
        results,
      },
      null,
      2,
    ),
  );

  await device.close();
}

console.log(results.map(r => `${r.flow}: ${r.passed ? 'PASS' : 'FAIL'}`).join('\n'));
