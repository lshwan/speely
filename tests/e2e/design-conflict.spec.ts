import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { multiContextTimeoutMs } from './helpers/ledger-accounts';

// UI suites share one loopback address. Honor the production rate limit instead
// of disabling it for tests; each scenario starts with a bounded request budget.
test.beforeEach(async ({ request }, info) => {
  const response = await request.get('/api/health');
  const remaining = Number(response.headers()['x-ratelimit-remaining']);

  if (Number.isFinite(remaining) && remaining < 60) {
    const seconds = Number(response.headers()['x-ratelimit-reset']);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60)
      throw new Error('Unexpected rate-limit reset header');
    info.setTimeout(info.timeout + (seconds + 1) * 1000);
    await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
  }
});

for (const choice of ['server', 'local'] as const)
  test(`two-tab design conflict resolves with ${choice} choice`, async ({ page, context }) => {
    test.setTimeout(multiContextTimeoutMs);
    await page.goto('/');
    await showSignUp(page);
    await page.getByLabel('이름', { exact: true }).fill('디자인충돌시험');
    await page
      .getByLabel('이메일', { exact: true })
      .fill(`design-conflict-${crypto.randomUUID()}@example.test`);
    await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
    await submitRegistration(page);
    await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
    await page.getByRole('button', { name: '저장하기', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('저장했어요');

    const second = await context.newPage();
    await second.goto('/');

    await second.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
    await second.getByRole('combobox', { name: '테마', exact: true }).selectOption('sage');
    await page.getByRole('combobox', { name: '테마', exact: true }).selectOption('peach');
    await page.getByRole('button', { name: '변경 저장', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('저장했어요');
    await second.getByRole('button', { name: '변경 저장', exact: true }).click();
    const panel = second.getByRole('region', { name: '디자인 저장 충돌' });

    await expect(panel).toBeVisible();
    await expect(panel).toBeFocused();
    await expect(panel.getByRole('heading').first()).toBeInViewport();
    await expect(second.locator('.app')).toHaveClass(/theme-sage/);

    await panel.getByText('서버 최신 디자인 미리보기', { exact: true }).click();
    await expect(panel.locator('.preview-card')).not.toHaveCount(0);
    await second.screenshot({
      path: `reports/design-conflict-${choice}-${test.info().project.name}.png`,
    });

    if (choice === 'server') {
      await panel.getByRole('button', { name: '최신 디자인 사용', exact: true }).click();
      await expect(second.locator('.app')).toHaveClass(/theme-peach/);
    } else {
      // Another edit after the preview must cause a second conflict, not overwrite it.
      await page.getByRole('combobox', { name: '글꼴', exact: true }).selectOption('hand');
      await page.getByRole('button', { name: '변경 저장', exact: true }).click();
      await expect(page.getByRole('status')).toContainText('저장했어요');
      const failed = second.waitForResponse(
        response =>
          response.request().method() === 'PUT' && response.url().includes('/dashboards/'),
      );
      await panel.getByRole('button', { name: '현재 편집으로 다시 저장', exact: true }).click();
      expect((await failed).status()).toBe(409);
      await expect(panel.locator('.diary-grid')).toHaveClass(/font-hand/);
      await panel.getByRole('button', { name: '현재 편집으로 다시 저장', exact: true }).click();
      await expect(second.getByRole('status')).toContainText('저장했어요');
    }

    await expect(panel).toHaveCount(0);
    const me = await (await second.request.get('/api/me')).json();
    const dashboards = await (
      await second.request.get(`/api/groups/${me.groups[0].id}/dashboards`)
    ).json();
    expect(dashboards).toHaveLength(1);
    expect(dashboards[0].document.theme).toBe(choice === 'server' ? 'peach' : 'sage');
    expect(dashboards[0].revision).toBe(choice === 'server' ? 2 : 4);

    await second.reload();
    await expect(second.locator('.app')).toHaveClass(
      choice === 'server' ? /theme-peach/ : /theme-sage/,
    );

    await second.close();
  });
