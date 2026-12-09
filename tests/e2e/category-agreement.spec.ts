import { test, expect, type Page } from '@playwright/test';
import { categoryAgreement, categoryRetentionNotice } from '../../domain/jev-category';
import { extractedRow, routeJevExtraction } from './helpers/jev-extraction';
import { openLedger, registerSyntheticAccount } from './helpers/ledger-accounts';
import { suggestEveryCategoryAsOther } from './helpers/category-suggestions';
import { submitRegistration, showSignUp } from './helpers/registration';

const source = '[Web발신] 삼성카드 승인 12,500원 2026-12-04 12:34 행복식당';

const row = extractedRow({
  issuer: '삼성카드',
  merchant: '행복식당',
  amount: 12500,
  amountText: '12,500원',
  date: '2026-12-04',
  time: '12:34',
});

function countSuggestionRequests(page: Page): () => number {
  let requests = 0;
  page.on('request', request => {
    if (request.url().endsWith('/api/categories/suggest')) requests++;
  });
  return () => requests;
}

async function readSource(page: Page): Promise<void> {
  await page.getByLabel('카드 사용 원문', { exact: true }).fill(source);
  await page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();
  await expect(page.locator('.draft')).toHaveCount(1);
}

async function closeImport(page: Page): Promise<void> {
  await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
  await page.getByRole('button', { name: '보관하지 않고 닫기', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test('sign-up asks for the categorization agreement and records it', async ({ page }) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('동의 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`agreement-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');

  const agreement = page.getByRole('checkbox', { name: categoryAgreement, exact: true });
  await expect(agreement).not.toBeChecked();
  await expect(page.getByRole('link', { name: '자세히', exact: true })).toHaveAttribute(
    'href',
    /\/privacy#categories$/,
  );
  await page.getByRole('button', { name: '내 가계부 만들기', exact: true }).click();
  await expect(agreement).toBeFocused();
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toHaveCount(0);

  await submitRegistration(page);
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
  expect((await (await page.request.get('/api/me')).json()).categoriesAgreed).toBe(true);
});

test('an account that never agreed sends nothing until it agrees once in the import sheet', async ({
  page,
}) => {
  await routeJevExtraction(page, () => ({ status: 200, transactions: [row] }));
  await suggestEveryCategoryAsOther(page);
  const suggestionRequests = countSuggestionRequests(page);
  const account = await registerSyntheticAccount(page.request, '예전 계정', 'never-agreed');
  await openLedger(page, account.personalGroupId);

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  const prompt = page.getByRole('region', { name: '분류 제안 동의', exact: true });
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText(categoryRetentionNotice);
  await expect(prompt).not.toContainText('Jev');
  await readSource(page);
  await expect(page.getByLabel('카테고리', { exact: true })).toHaveValue('기타');
  await expect(page.getByRole('button', { name: 'Jev로 분류 다시 제안', exact: true })).toHaveCount(
    0,
  );
  expect(suggestionRequests()).toBe(0);

  await prompt.getByRole('button', { name: '동의하고 분류 제안 받기', exact: true }).click();
  await expect(prompt).toHaveCount(0);
  await expect(page.getByText(categoryRetentionNotice, { exact: false })).toHaveCount(0);
  await closeImport(page);

  await page.reload();
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await expect(page.getByRole('region', { name: '분류 제안 동의', exact: true })).toHaveCount(0);
  await readSource(page);
  await expect.poll(suggestionRequests).toBe(1);
  expect((await (await page.request.get('/api/me')).json()).categoriesAgreed).toBe(true);
});
