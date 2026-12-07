import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';

test.beforeEach(async ({ request }, info) => {
  const health = await request.get('/api/health'),
    left = Number(health.headers()['x-ratelimit-remaining']);

  if (Number.isFinite(left) && left < 80) {
    const seconds = Number(health.headers()['x-ratelimit-reset']);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60)
      throw Error('Invalid rate window');
    info.setTimeout(info.timeout + (seconds + 1) * 1000);
    await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
  }
});

test('retry rejection 401 retains an uncertain design save across reload', async ({ page }) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('저장대기유지');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`design-retry-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await page.getByRole('combobox', { name: '테마', exact: true }).selectOption('peach');

  let attempt = 0;

  await page.route('**/api/groups/*/dashboards/*', async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    attempt++;
    if (attempt === 1) return route.abort('failed');
    return route.fulfill({ status: 401, json: { error: '일시적인 재시도 거절 시험' } });
  });

  await page.getByRole('button', { name: '변경 저장', exact: true }).click();
  await expect(page.locator('.banner.error')).toBeVisible();
  await page.reload();

  const recovery = page.getByRole('region', { name: '디자인 저장 요청 복구' });

  const resume = async () => {
    await recovery.getByRole('button', { name: '저장 요청 이어서 확인', exact: true }).click();
    await recovery.getByRole('button', { name: '보관한 저장 요청 확인', exact: true }).click();
  };

  await resume();
  await expect(page.locator('.banner.error')).toBeVisible();
  expect(attempt).toBe(2);

  await page.reload();
  await expect(recovery).toBeVisible();

  await page.unroute('**/api/groups/*/dashboards/*');
  await resume();
  await expect(recovery).toHaveCount(0);

  const me = await (await page.request.get('/api/me')).json();
  const rows = await (await page.request.get(`/api/groups/${me.groups[0].id}/dashboards`)).json();
  expect(rows).toHaveLength(1);
  expect(rows[0].revision).toBe(1);
  expect(rows[0].document.theme).toBe('peach');
});
