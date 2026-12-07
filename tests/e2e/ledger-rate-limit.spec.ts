import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';

test('rate limited initial ledger reports delay and explicit retry restores real data', async ({
  page,
}) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('요청 제한 시험');

  await page
    .getByLabel('이메일', { exact: true })
    .fill(`rate-ledger-${crypto.randomUUID()}@example.test`);

  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  await expect(page.locator('.big-money')).toHaveText('0원');

  let blocked = true,
    requests = 0;

  await page.route('**/api/groups/*/categories', async route => {
    requests++;

    if (blocked)
      await route.fulfill({
        status: 429,
        contentType: 'application/json',
        headers: { 'Retry-After': '43' },
        body: JSON.stringify({ error: '잠시 후 다시 시도하세요.' }),
      });
    else await route.continue();
  });

  await page.reload();
  await expect(
    page.getByText('요청이 잠시 많아졌어요. 43초 후 다시 시도해 주세요.', { exact: true }),
  ).toBeVisible();
  await expect(page.locator('.big-money')).toHaveCount(0);
  expect(requests).toBe(1);
  blocked = false;
  await page.getByRole('button', { name: '소비 내역 다시 불러오기', exact: true }).click();
  await expect(page.locator('.big-money')).toHaveText('0원');
  await expect(
    page.getByRole('button', { name: '소비 가져오기', exact: true }).first(),
  ).toBeVisible();
  expect(requests).toBe(2);
});
