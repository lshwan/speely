import { suggestEveryCategoryAsOther } from './helpers/category-suggestions';
import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { extractedRow, routeJevExtraction } from './helpers/jev-extraction';

test('decimal fragment cannot be saved until corrected', async ({ page }) => {
  // Deliberately wrong extraction reply; actual source validator, review UI and API.
  await routeJevExtraction(page, () => ({
    status: 200,
    transactions: [
      {
        ...extractedRow({
          issuer: '삼성카드',
          merchant: '카페',
          amount: 12,
          amountText: '12.50원',
          date: '2026-09-08',
          time: '12:00',
        }),
        category: '카페',
      },
    ],
  }));

  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('금액 확인 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`amount-evidence-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByLabel('카드 사용 원문').fill('삼성카드 승인 12.50원 카페 2026-09-08 12:00');
  await suggestEveryCategoryAsOther(page);
  await page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();

  const amount = page.getByRole('spinbutton', { name: '금액', exact: true });
  await expect(amount).toHaveValue('');

  let writes = 0;

  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/transactions')) writes++;
  });

  await page.getByRole('button', { name: '확인한 내역 1건 등록', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('금액');
  expect(writes).toBe(0);

  const me = await (await page.request.get('/api/me')).json();
  const endpoint = `/api/groups/${me.groups[0].id}/transactions`;
  expect(await (await page.request.get(endpoint)).json()).toEqual([]);

  await amount.fill('1250');
  await page.getByRole('button', { name: '확인한 내역 1건 등록', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();

  const rows = await (await page.request.get(endpoint)).json();
  expect(rows).toHaveLength(1);
  expect(rows[0].amount).toBe(1250);
  expect(writes).toBe(1);
});
