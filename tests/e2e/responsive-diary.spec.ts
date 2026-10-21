import { test, expect } from '@playwright/test';
import { submitRegistration } from './helpers/registration';

test('narrow-to-wide viewport changes preserve input and keep a large total readable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/');
  await page.getByLabel('이름', { exact: true }).fill('화면크기시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`reflow-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill('화면전환 테스트');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill('1234567');

  for (const width of [744, 980, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.getByLabel('어디에서', { exact: true })).toHaveValue('화면전환 테스트');
    await expect(page.getByLabel('금액', { exact: true })).toHaveValue('1234567');
    const bounds = await page
      .getByRole('dialog')
      .evaluate(dialog => ({ width: dialog.clientWidth, scroll: dialog.scrollWidth }));
    expect(bounds.scroll).toBeLessThanOrEqual(bounds.width + 1);
  }

  await page.screenshot({ path: `reports/responsive-form-${test.info().project.name}.png` });

  // Resize rendered text without changing OS settings or user data.
  await page.getByRole('dialog').evaluate(dialog => {
    const elements = [dialog, ...dialog.querySelectorAll<HTMLElement>('*')].filter(
      (element): element is HTMLElement => element instanceof HTMLElement,
    );
    const sizes = elements.map(element => parseFloat(getComputedStyle(element).fontSize));
    elements.forEach((element, index) => {
      element.style.fontSize = `${sizes[index] * 2}px`;
    });
  });

  const enlargedForm = await page
    .getByRole('dialog')
    .evaluate(dialog => ({ width: dialog.clientWidth, scroll: dialog.scrollWidth }));
  expect(
    enlargedForm.scroll,
    'Large text must not push import controls outside the dialog',
  ).toBeLessThanOrEqual(enlargedForm.width + 1);
  await expect(page.getByLabel('어디에서', { exact: true })).toHaveValue('화면전환 테스트');
  await expect(page.getByLabel('금액', { exact: true })).toHaveValue('1234567');
  await page.screenshot({
    path: `reports/responsive-import-large-text-${test.info().project.name}.png`,
  });
  // Submit while enlarged, including scrolling the action into view.
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.big-money')).toContainText('1,234,567');

  for (const width of [320, 744, 980]) {
    await page.setViewportSize({ width, height: 800 });

    const layout = await page.locator('.big-money').evaluate(total => {
      const range = document.createRange();
      range.selectNodeContents(total);

      const text = range.getBoundingClientRect(),
        box = total.getBoundingClientRect();

      return {
        textLeft: text.left,
        textRight: text.right,
        left: box.left,
        right: box.right,
        page: document.documentElement.scrollWidth,
        viewport: innerWidth,
      };
    });

    expect(layout.page).toBeLessThanOrEqual(layout.viewport + 1);
    expect(layout.textLeft).toBeGreaterThanOrEqual(layout.left - 1);
    expect(layout.textRight).toBeLessThanOrEqual(layout.right + 1);
  }

  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await page.getByRole('combobox', { name: '테마', exact: true }).selectOption('peach');
  await page.getByRole('button', { name: '변경 저장', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('저장');
  await page.reload();
  await expect(page.locator('.app')).toHaveClass(/theme-peach/);
  await expect(page.locator('.big-money')).toContainText('1,234,567');

  // Controlled text-resize probe, not an OS accessibility/font-scaling claim.
  await page.locator('.big-money').evaluate(total => {
    (total as HTMLElement).style.fontSize = `${parseFloat(getComputedStyle(total).fontSize) * 2}px`;
  });

  const enlarged = await page.locator('.big-money').evaluate(total => {
    const range = document.createRange();
    range.selectNodeContents(total);

    const text = range.getBoundingClientRect(),
      box = total.getBoundingClientRect(),
      card = total.closest('.widget')!.getBoundingClientRect();

    return {
      textRight: text.right,
      right: box.right,
      textBottom: text.bottom,
      cardBottom: card.bottom,
    };
  });

  expect(enlarged.textRight).toBeLessThanOrEqual(enlarged.right + 1);
  expect(enlarged.textBottom).toBeLessThanOrEqual(enlarged.cardBottom);
  await page.screenshot({
    path: `reports/responsive-diary-${test.info().project.name}.png`,
    fullPage: true,
  });
});
