import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { e2eOrigin } from './helpers/e2e-servers';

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

for (const scenario of [
  'before-commit',
  'after-commit',
  'conflict-local',
  'conflict-server',
] as const)
  test(`design save restart: ${scenario}`, async ({ page }) => {
    await page.goto('/');
    await showSignUp(page);
    await page.getByLabel('이름', { exact: true }).fill('저장복구시험');
    await page
      .getByLabel('이메일', { exact: true })
      .fill(`design-save-${crypto.randomUUID()}@example.test`);
    await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
    await submitRegistration(page);

    await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
    await page.getByRole('combobox', { name: '테마', exact: true }).selectOption('peach');

    let request: any,
      requestUrl = '';

    await page.route('**/api/groups/*/dashboards/*', async route => {
      if (route.request().method() !== 'PUT') return route.continue();

      request = route.request().postDataJSON();
      requestUrl = route.request().url();

      if (scenario !== 'before-commit') {
        const response = await route.fetch();
        expect(response.status()).toBe(200);
      }

      await route.abort('failed');
    });

    await page.getByRole('button', { name: '변경 저장', exact: true }).click();
    await expect(page.locator('.banner.error')).toBeVisible();

    const me = await (await page.request.get('/api/me')).json();
    const read = async () =>
      await (await page.request.get(`/api/groups/${me.groups[0].id}/dashboards`)).json();
    expect(await read()).toHaveLength(scenario === 'before-commit' ? 0 : 1);

    if (scenario.startsWith('conflict')) {
      const response = await page.request.put(requestUrl, {
        headers: { 'x-csrf-token': me.csrf, origin: e2eOrigin() },
        data: { revision: 1, document: { ...request.document, theme: 'sage' } },
      });

      expect(response.status()).toBe(200);
    }

    await page.unroute('**/api/groups/*/dashboards/*');
    await page.reload();

    const recovery = page.getByRole('region', { name: '디자인 저장 요청 복구' });
    await expect(recovery).toBeVisible();

    await recovery.getByRole('button', { name: '저장 요청 이어서 확인', exact: true }).click();
    await recovery.getByRole('button', { name: '보관한 저장 요청 확인', exact: true }).click();

    if (scenario.startsWith('conflict')) {
      const conflict = page.getByRole('region', { name: '디자인 저장 충돌' });
      await expect(conflict).toBeVisible();

      await conflict
        .getByRole('button', {
          name: scenario === 'conflict-local' ? '현재 편집으로 다시 저장' : '최신 디자인 사용',
          exact: true,
        })
        .click();
      await expect(conflict).toHaveCount(0);
    }

    await expect(recovery).toHaveCount(0);

    const rows = await read();
    expect(rows).toHaveLength(1);
    expect(rows[0].revision).toBe(
      scenario === 'conflict-local' ? 3 : scenario === 'conflict-server' ? 2 : 1,
    );
    expect(rows[0].document.theme).toBe(scenario === 'conflict-server' ? 'sage' : 'peach');

    await page.reload();
    await expect(page.locator('.app')).toHaveClass(
      scenario === 'conflict-server' ? /theme-sage/ : /theme-peach/,
    );
    await expect(recovery).toHaveCount(0);
  });
