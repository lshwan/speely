import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';

test('malformed CSV stays editable and makes no model download or transaction write', async ({
  page,
}) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('CSV 구조 시험');
  await page.getByLabel('이메일', { exact: true }).fill(`csv-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  let modelDownloads = 0,
    writes = 0;

  page.on('request', request => {
    if (request.url().includes('/models/')) modelDownloads++;
    if (request.method() === 'POST' && request.url().includes('/transactions')) writes++;
  });

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  const raw = '날짜,가맹점,금액\n2026-09-09,"닫히지 않은 가맹점,5000원';
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetic-broken.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(raw),
  });
  await expect(page.getByLabel('카드 사용 원문')).toHaveValue(raw);
  await page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('CSV의 닫히지 않은 따옴표');
  await expect(page.getByLabel('카드 사용 원문')).toHaveValue(raw);
  await expect(page.getByLabel('카드 사용 원문')).toBeEditable();

  expect(modelDownloads).toBe(0);
  expect(writes).toBe(0);

  await page.getByRole('button', { name: '가져오기 닫기' }).click();
  await expect(page.locator('.big-money')).toContainText('0');
});

test('a CSV longer than one import is offered in parts that each start with the header', async ({
  page,
}) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('CSV 묶음 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`csv-parts-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  const header = '거래일자,가맹점명,이용금액';
  const rows = Array.from(
    { length: 250 },
    (_, i) =>
      `2026-09-${String((i % 28) + 1).padStart(2, '0')},합성가맹점${'가'.repeat(40)}${i},${1000 + i}`,
  );
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetic-long.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`${header}\n${rows.join('\n')}`),
  });

  const partSelect = page.getByRole('combobox', { name: '가져올 묶음', exact: true });
  await expect(partSelect.locator('option')).toHaveCount(3);
  const source = page.getByLabel('카드 사용 원문');
  await expect(source).toHaveValue(`${header}\n${rows.slice(0, 100).join('\n')}`);

  await partSelect.selectOption('2');
  await expect(source).toHaveValue(`${header}\n${rows.slice(200).join('\n')}`);

  await source.fill('2026-09-09 합성가맹점 5000원');
  await expect(partSelect).toHaveCount(0);
});
