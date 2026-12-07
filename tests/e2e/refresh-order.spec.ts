import { test, expect, type Page } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { expectLedgerViews, recordedRow } from './helpers/ledger-views';

async function record(page: Page, merchant: string, amount: string) {
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill(merchant);
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill(amount);
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

for (const staleFails of [false, true])
  test(`late ${staleFails ? 'failed' : 'successful'} ledger refresh cannot replace newer saved state`, async ({
    page,
  }) => {
    await page.goto('/');
    await showSignUp(page);
    await page.getByLabel('이름', { exact: true }).fill('조회 순서 시험');
    await page
      .getByLabel('이메일', { exact: true })
      .fill(`refresh-${crypto.randomUUID()}@example.test`);
    await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
    await submitRegistration(page);
    await expect(page.locator('.big-money')).toHaveText('0원');

    let release!: () => void,
      held = false,
      captured = false;

    const gate = new Promise<void>(resolve => {
      release = resolve;
    });

    await page.route('**/api/groups/*/transactions', async route => {
      if (route.request().method() !== 'GET' || held) {
        await route.continue();
        return;
      }

      held = true;
      const response = await route.fetch(); // Actual snapshot after the first committed import.
      captured = true;
      await gate;

      if (staleFails)
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          headers: { 'x-speely-test-stale': '1' },
          body: JSON.stringify({ error: 'delayed test failure' }),
        });
      else
        await route.fulfill({
          response,
          headers: { ...response.headers(), 'x-speely-test-stale': '1' },
        });
    });

    try {
      await record(page, 'FIRST REFRESH CAFE', '9000');
      await expect.poll(() => captured).toBe(true);
      await record(page, 'SECOND REFRESH SHOP', '6000');
      await expect(page.locator('.big-money')).toHaveText('15,000원');
      const stale = page.waitForResponse(
        response => response.headers()['x-speely-test-stale'] === '1',
      );

      release();
      await (await stale).finished();

      await page.evaluate(
        () =>
          new Promise<void>(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await expect(page.locator('.big-money')).toHaveText('15,000원');
      await expect(page.getByRole('button', { name: '소비 내역 다시 불러오기' })).toHaveCount(0);
      await expectLedgerViews(page, {
        state: {
          rows: [
            recordedRow('조회 순서 시험', {
              merchant: 'FIRST REFRESH CAFE',
              amountWon: 9000,
              category: '식비',
            }),
            recordedRow('조회 순서 시험', {
              merchant: 'SECOND REFRESH SHOP',
              amountWon: 6000,
              category: '식비',
            }),
          ],
        },
        viewer: '조회 순서 시험',
      });
      const me = await (await page.request.get('/api/me')).json();
      const rows = await (
        await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)
      ).json();

      expect(rows).toHaveLength(2);
      expect(rows.reduce((sum: number, row: { amount: number }) => sum + row.amount, 0)).toBe(
        15000,
      );
    } finally {
      release();
    }
  });
