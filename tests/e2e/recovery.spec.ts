import { test, expect } from '@playwright/test';

test('recovery request shows actual unconfigured mail response and returns to login', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: '비밀번호를 잊으셨나요?' }).click();

  await page.getByLabel('가입 이메일').fill('recovery-ui@example.test');
  const response = page.waitForResponse(received =>
    received.url().endsWith('/api/auth/recovery/request'),
  );

  await page.getByRole('button', { name: '복구 안내 요청' }).click();
  expect((await response).status()).toBe(503);

  await expect(page.getByRole('alert')).toContainText(
    '계정 복구 메일 발송이 아직 준비되지 않았어요.',
  );

  await page.getByRole('button', { name: '로그인 화면으로 돌아가기' }).click();
  await expect(page.getByRole('button', { name: '로그인', exact: true })).toBeVisible();
});

test('recovery fragment is removed, mismatched passwords do not submit and unavailable service remains honest', async ({
  page,
}) => {
  const token = 'a'.repeat(64);
  let posts = 0;

  page.on('request', request => {
    if (request.url().endsWith('/api/auth/recovery/confirm')) posts++;
  });

  await page.goto('/#recover=' + token);
  await expect(page.getByRole('heading', { name: '새 비밀번호 설정' })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);

  await page.getByLabel('새 비밀번호', { exact: true }).fill('replacement-password-123!');
  await page.getByLabel('새 비밀번호 확인', { exact: true }).fill('different-password-123!');

  await page.getByRole('button', { name: '새 비밀번호 저장' }).click();
  await expect(page.getByRole('alert')).toContainText('서로 달라요');
  expect(posts).toBe(0);

  await page.getByLabel('새 비밀번호 확인', { exact: true }).fill('replacement-password-123!');
  await page.getByRole('button', { name: '새 비밀번호 저장' }).click();
  await expect(page.getByRole('alert')).toContainText('아직 준비되지 않았어요');
  expect(posts).toBe(1);

  await page.goto('/#recover=' + token);
  await expect(page).toHaveURL(/\/$/);

  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain(token);
});

test('malformed recovery links cannot submit', async ({ page }) => {
  await page.goto('/#recover=invalid');
  await expect(page.getByRole('alert')).toContainText('링크 형식');
  await expect(page.getByRole('button', { name: '새 비밀번호 저장' })).toHaveCount(0);

  await page.getByRole('button', { name: '로그인 화면으로 돌아가기' }).click();
  await expect(page.getByRole('button', { name: '로그인', exact: true })).toBeVisible();
});
