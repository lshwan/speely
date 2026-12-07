import { categoryDisclosure, categoryDisclosureLine } from '../../domain/jev-category';
import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { extractedRow, routeJevExtraction } from './helpers/jev-extraction';
import { openPreviewRow } from './helpers/import-steps';

const syntheticSource = '합성카드 승인 9,000원 2026-09-09 12:30 합성택시';

test('failed Jev classification retains extracted rows and retry changes category only', async ({
  page,
}) => {
  await routeJevExtraction(page, () => ({
    status: 200,
    transactions: [
      extractedRow({
        issuer: '합성카드',
        merchant: '합성택시',
        amount: 9000,
        amountText: '9,000원',
        date: '2026-09-09',
        time: '12:30',
      }),
    ],
  }));

  let calls = 0;

  await page.route('**/api/categories/suggest', async route => {
    expect(route.request().postDataJSON()).toEqual({
      merchants: ['합성택시'],
      batchId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });

    if (++calls === 1) await route.fulfill({ status: 503, json: { error: '시험 Jev 연결 실패' } });
    else
      await route.fulfill({
        json: { model: 'jev-1.13.0', categories: [{ category: '교통', confidence: 0.99 }] },
      });
  });

  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('Jev 재시도');
  await page.getByLabel('이메일', { exact: true }).fill(`jev-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await expect(page.getByText(categoryDisclosureLine, { exact: true })).toBeVisible();
  await expect(page.getByText(categoryDisclosure, { exact: false })).toBeAttached();

  await page.getByLabel('카드 사용 원문', { exact: true }).fill(syntheticSource);
  await page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();

  await expect(page.getByRole('alert')).toHaveText('시험 Jev 연결 실패');

  const row = page.locator('.draft');
  await expect(row).toHaveCount(1);
  await openPreviewRow(row);

  await expect(row.getByRole('combobox', { name: '카테고리', exact: true })).toHaveValue('기타');
  await page.getByRole('button', { name: 'Jev로 분류 다시 제안', exact: true }).click();
  await expect(row.getByRole('combobox', { name: '카테고리', exact: true })).toHaveValue('교통');

  await expect(row.getByLabel('금액', { exact: true })).toHaveValue('9,000');
  await page.getByRole('button', { name: '이전', exact: true }).click();
  await expect(page.getByLabel('카드 사용 원문', { exact: true })).toHaveValue(syntheticSource);

  const me = await (await page.request.get('/api/me')).json();
  expect(
    await (await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json(),
  ).toHaveLength(0);
  expect(calls).toBe(2);
});

test('cancelled preview classification preserves edits and permits a clean retry', async ({
  page,
}) => {
  await routeJevExtraction(page, () => ({
    status: 200,
    transactions: [
      extractedRow({
        issuer: '합성카드',
        merchant: '합성택시',
        amount: 9000,
        amountText: '9,000원',
        date: '2026-09-09',
        time: '12:30',
      }),
    ],
  }));

  let release!: () => void;
  const delayed = new Promise<void>(resolve => {
    release = resolve;
  });
  let calls = 0;
  // The read itself asks once; the retry under test is the next request.
  const suggestionAfterRead = 1;

  await page.route('**/api/categories/suggest', async route => {
    if (++calls === suggestionAfterRead + 1) await delayed;
    await route
      .fulfill({
        json: { model: 'jev-1.13.0', categories: [{ category: '교통', confidence: 0.99 }] },
      })
      .catch(() => {});
  });

  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('분류 중지 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`jev-stop-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

  await page.getByLabel('카드 사용 원문', { exact: true }).fill(syntheticSource);
  await page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();

  const row = page.locator('.draft');
  await expect(row).toHaveCount(1);
  await openPreviewRow(row);

  await row.getByLabel('금액', { exact: true }).fill('9100');
  await row.getByLabel('카테고리', { exact: true }).selectOption('쇼핑');

  await page.getByRole('button', { name: 'Jev로 분류 다시 제안', exact: true }).click();

  try {
    await expect.poll(() => calls).toBe(suggestionAfterRead + 1);
    await expect(row.getByLabel('금액', { exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: '가져오기 닫기', exact: true })).toBeDisabled();
    const stop = page.getByRole('button', { name: '분류 제안 중지', exact: true });
    await expect(stop).toBeVisible({ timeout: 3000 });

    await row.getByLabel('금액', { exact: true }).scrollIntoViewIfNeeded();
    await expect(stop).toBeInViewport();

    await page.screenshot({ path: `reports/jev-preview-cancel-${test.info().project.name}.png` });
    await stop.click();

    await expect(page.getByRole('alert')).toContainText('중지');
  } finally {
    release();
  }

  await expect(row.getByLabel('금액', { exact: true })).toBeEnabled();

  await expect(row.getByLabel('금액', { exact: true })).toHaveValue('9,100');
  await expect(row.getByLabel('카테고리', { exact: true })).toHaveValue('쇼핑');

  await page.getByRole('button', { name: 'Jev로 분류 다시 제안', exact: true }).click();

  await expect(row.getByLabel('카테고리', { exact: true })).toHaveValue('교통');
  await expect(row.getByLabel('금액', { exact: true })).toHaveValue('9,100');

  await expect(page.getByRole('button', { name: '분류 제안 중지', exact: true })).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Jev 분류 제안 중' })).toHaveCount(0);

  const me = await (await page.request.get('/api/me')).json();
  expect(
    await (await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json(),
  ).toHaveLength(0);
  expect(calls).toBe(suggestionAfterRead + 2);
});
