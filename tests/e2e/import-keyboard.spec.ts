import { suggestEveryCategoryAsOther } from './helpers/category-suggestions';
import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { routeJevExtraction } from './helpers/jev-extraction';

test('import dialog contains keyboard focus while inference disables every control and restores its opener', async ({
  page,
}) => {
  // Explicit extraction timing double: this test makes no extraction-quality claim.
  const probe: { finish?: () => void } = {};
  const finished = new Promise<void>(resolve => {
    probe.finish = resolve;
  });

  await routeJevExtraction(page, async () => {
    await finished;
    return { status: 503, error: '시험 읽기 종료' };
  });

  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('키보드 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`keyboard-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);
  const opener = page.getByRole('button', { name: '소비 가져오기', exact: true }).first();
  await opener.click();
  const dialog = page.getByRole('dialog');
  await expect(page.getByRole('button', { name: '가져오기 닫기' })).toBeFocused();
  await page.getByLabel('카드 사용 원문').fill('SYNTHETIC KEYBOARD INPUT');
  await suggestEveryCategoryAsOther(page);
  await page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();
  await expect(page.getByRole('button', { name: '가져오기 닫기' })).toBeDisabled();

  for (const key of ['Tab', 'Shift+Tab', 'Tab']) {
    await page.keyboard.press(key);
    await expect
      .poll(() => dialog.evaluate(element => element.contains(document.activeElement)))
      .toBe(true);
  }

  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();

  probe.finish?.();
  await expect(page.getByRole('alert')).toContainText('시험 읽기 종료');
  await page.getByRole('button', { name: '가져오기 닫기' }).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true })).toBeFocused();

  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: '가져오기 닫기' })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});
