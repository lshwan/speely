import { _android, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

const devices = await _android.devices();

const device = devices.find(device => device.serial() === 'emulator-5556');

if (!device) throw new Error('Speely isolated emulator is not connected');

const page = await (await device.webView({ pkg: 'app.speely.diary' })).page();

page.setDefaultTimeout(15000);

const results = [];

try {
  await page.getByLabel('이름', { exact: true }).fill('안드로이드테스터');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`android-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByRole('button', { name: '내 가계부 만들기' }).click();
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
  results.push({ flow: 'native registration and API session', passed: true });
  await page.reload();
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
  results.push({ flow: 'native session survives WebView reload', passed: true });
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill('에뮬레이터카페');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill('4500');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.big-money')).toContainText('4,500');
  results.push({ flow: 'native manual transaction and deterministic total', passed: true });
  await page.screenshot({ path: 'reports/android-webview.png' });
} catch (error) {
  results.push({
    flow: 'native UI flow',
    passed: false,
    error: String(error),
    page: await page.locator('body').innerText(),
  });
  process.exitCode = 1;
} finally {
  await writeFile(
    'reports/android-eval.json',
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        device: 'isolated Android 35 ARM64 emulator, not physical device',
        results,
      },
      null,
      2,
    ),
  );

  await device.close();
}

console.log(results.map(result => `${result.flow}: ${result.passed ? 'PASS' : 'FAIL'}`).join('\n'));
