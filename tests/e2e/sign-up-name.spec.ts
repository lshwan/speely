import { test, expect } from '@playwright/test';
import { agreeToCategorySuggestions, showSignUp } from './helpers/registration';

test('sign-up marks a blank name next to the name field without sending it', async ({ page }) => {
  let registrations = 0;
  await page.route('**/api/auth/register', async route => {
    registrations++;
    await route.continue();
  });

  await page.goto('/');
  await showSignUp(page);
  const name = page.getByLabel('이름', { exact: true });
  await name.fill('   ');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`blank-name-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await agreeToCategorySuggestions(page);
  await page.getByRole('button', { name: '내 가계부 만들기', exact: true }).click();

  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAccessibleDescription('이름을 입력하세요.');
  await expect(name).toBeFocused();
  await expect(page.getByText('입력 형식을 확인하세요.')).toHaveCount(0);
  expect(registrations).toBe(0);

  await name.fill('가입 이름 시험');
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('이름을 입력하세요.')).toHaveCount(0);
});
