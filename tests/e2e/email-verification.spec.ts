import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';

test('settings hide email verification while the server cannot send mail', async ({
  page,
  isMobile,
}) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('인증테스터');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`verification-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('verification-password-123!');
  await submitRegistration(page);

  const statusChecked = page.waitForResponse(response =>
    response.url().endsWith('/api/account/email-verification'),
  );
  await page.getByRole('button', { name: isMobile ? '설정 열기' : '설정', exact: true }).click();
  expect(await (await statusChecked).json()).toMatchObject({ available: false });
  await expect(page.getByRole('button', { name: '비밀번호 변경', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '이메일 인증', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '이메일 인증', exact: true })).toHaveCount(0);
});

test('verification link requires account login and removes its token before login', async ({
  page,
}) => {
  const token = 'b'.repeat(64);
  await page.goto('/#verify=' + token);
  await expect(
    page.getByText('이메일 인증을 계속하려면 해당 계정으로 로그인해 주세요.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: '로그인', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);

  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain(token);
});

test('failed verification status stops loading and retries the actual API', async ({
  page,
  isMobile,
}) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('재연결시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`retry-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('verification-password-123!');
  await submitRegistration(page);

  await page.route('**/api/account/email-verification', route => route.abort());
  await page.getByRole('button', { name: isMobile ? '설정 열기' : '설정', exact: true }).click();
  await page.getByRole('button', { name: '이메일 인증', exact: true }).click();
  const panel = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '이메일 인증', exact: true }) });

  await expect(panel.getByRole('alert')).toContainText('서버에 연결하지 못했어요');
  await expect(panel.getByText('인증 상태를 확인하고 있어요.', { exact: true })).toHaveCount(0);

  await page.unroute('**/api/account/email-verification');
  await panel.getByRole('button', { name: '인증 상태 다시 확인' }).click();
  await expect(panel.getByRole('status')).toContainText('발송을 준비 중');
  await expect(panel.getByRole('alert')).toHaveCount(0);
});
