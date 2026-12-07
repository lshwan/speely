import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';

test.beforeEach(async ({ request }, info) => {
  const health = await request.get('/api/health'),
    left = Number(health.headers()['x-ratelimit-remaining']);

  if (Number.isFinite(left) && left < 60) {
    const seconds = Number(health.headers()['x-ratelimit-reset']);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60)
      throw Error('Invalid rate window');
    info.setTimeout(info.timeout + (seconds + 1) * 1000);
    await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
  }
});

for (const remote of [false, true])
  test(
    remote
      ? 'restored design draft requires conflict choice after remote change'
      : 'encrypted design draft survives reload and clears after one server save',
    async ({ page, context }) => {
      await page.goto('/');
      await showSignUp(page);
      await page.getByLabel('이름', { exact: true }).fill('디자인초안시험');
      await page
        .getByLabel('이메일', { exact: true })
        .fill(`design-draft-${crypto.randomUUID()}@example.test`);
      await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
      await submitRegistration(page);

      await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();

      if (remote) {
        await page.getByRole('button', { name: '저장하기', exact: true }).click();
        await expect(page.getByRole('status')).toContainText('저장했어요');
      }

      await page.getByRole('combobox', { name: '테마', exact: true }).selectOption('peach');
      await page.getByRole('combobox', { name: '글꼴', exact: true }).selectOption('hand');

      await page.getByRole('button', { name: '디자인 기기에 보관', exact: true }).click();
      await expect(
        page.getByRole('region', { name: '디자인 초안 보관' }).getByRole('status'),
      ).toContainText('암호화');

      await page
        .getByRole('region', { name: '디자인 초안 보관' })
        .screenshot({ path: `reports/design-draft-${test.info().project.name}.png` });

      const me = await (await page.request.get('/api/me')).json(),
        group = me.groups[0].id;

      const read = async () =>
        await (await page.request.get(`/api/groups/${group}/dashboards`)).json();
      expect((await read()).length).toBe(remote ? 1 : 0);

      if (remote) {
        const second = await context.newPage();
        await second.goto('/');
        await second.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
        await second.getByRole('combobox', { name: '테마', exact: true }).selectOption('sage');
        await second.getByRole('button', { name: '변경 저장', exact: true }).click();
        await expect(second.locator('.banner.success')).toContainText('저장했어요');
        await second.close();
      }

      await page.reload();
      await expect(page.locator('.app')).toHaveClass(remote ? /theme-sage/ : /theme-paper/);

      await page.getByRole('button', { name: '디자인 초안 이어 쓰기', exact: true }).click();
      await page.getByRole('button', { name: '보관한 디자인으로 바꾸기', exact: true }).click();
      await expect(page.locator('.app')).toHaveClass(/theme-peach/);
      await expect(page.locator('.diary-grid').last()).toHaveClass(/font-hand/);

      // Native bridges may reorder JSON keys; include this regression in every run.
      await page.route('**/dashboards/*', async route => {
        if (route.request().method() !== 'PUT') return route.continue();
        const response = await route.fetch();
        const reorder = (value: unknown): unknown => {
          if (Array.isArray(value)) return value.map(reorder);
          if (!value || typeof value !== 'object') return value;
          return Object.fromEntries(
            Object.entries(value)
              .reverse()
              .map(([key, item]) => [key, reorder(item)]),
          );
        };
        await route.fulfill({ response, json: reorder(await response.json()) });
      });

      await page.getByRole('button', { name: '변경 저장', exact: true }).click();

      if (remote) {
        const conflict = page.getByRole('region', { name: '디자인 저장 충돌' });
        await expect(conflict).toBeVisible();
        await conflict
          .getByRole('button', { name: '현재 편집으로 다시 저장', exact: true })
          .click();
        await expect(conflict).toHaveCount(0);
      }

      await expect(
        page.getByRole('button', { name: '디자인 초안 이어 쓰기', exact: true }),
      ).toHaveCount(0);

      const rows = await read();
      expect(rows).toHaveLength(1);
      expect(rows[0].document.theme).toBe('peach');
      expect(rows[0].document.font).toBe('hand');
      expect(rows[0].revision).toBe(remote ? 3 : 1);

      await page.reload();
      await expect(page.locator('.app')).toHaveClass(/theme-peach/);
      await expect(
        page.getByRole('button', { name: '디자인 초안 이어 쓰기', exact: true }),
      ).toHaveCount(0);
    },
  );
