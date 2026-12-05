import { test, expect } from '@playwright/test';
import { submitRegistration } from './helpers/registration';

const privacyPolicyUrl = 'https://speely.app/privacy';

test('sign-up and settings link to the public privacy policy', async ({ page }, info) => {
  await page.goto('/');
  const policyLink = page.getByRole('link', { name: '개인정보 처리방침', exact: true });
  await expect(policyLink).toHaveAttribute('href', privacyPolicyUrl);

  await page.getByLabel('이름', { exact: true }).fill('방침 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`policy-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  const settingsName = info.project.name === 'mobile' ? '설정 열기' : '설정';
  await page.getByRole('button', { name: settingsName, exact: true }).click();
  await expect(policyLink).toHaveAttribute('href', privacyPolicyUrl);
});
