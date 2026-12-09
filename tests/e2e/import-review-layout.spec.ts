import { test as base, expect, type Locator, type Page } from '@playwright/test';
import {
  registerSyntheticAccount,
  seedTransactions,
  type SyntheticAccount,
} from './helpers/ledger-accounts';
import {
  approveTableRows,
  expectDialogFits,
  nextTableStep,
  openPreviewRow,
} from './helpers/import-steps';

const viewports = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet landscape', width: 1024, height: 768 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

const tableRowCount = 60;

/** A synthetic statement long enough that its rows must scroll inside their own region. */
const longTable = [
  '가맹점,이용금액,이용일',
  ...Array.from(
    { length: tableRowCount },
    (_, row) =>
      `합성가게${row + 1},${1000 + row},2026-08-${String((row % 28) + 1).padStart(2, '0')}`,
  ),
].join('\n');

const test = base.extend<{ account: SyntheticAccount }>({
  account: [
    async ({ page }, use) => {
      // Never agreed to categorization, so the table import sends nothing to Jev.
      const account = await registerSyntheticAccount(page.request, '단계시험', 'never-agreed');
      await page.goto('/');
      await expect(page.locator('.app')).toBeVisible();
      await use(account);
    },
    { auto: true },
  ],
});

async function openTableReview(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('카드 사용 원문', { exact: true }).fill(longTable);
  await dialog.getByRole('button', { name: '표 구조 확인', exact: true }).click();
  return dialog;
}

async function expectScrollsInside(region: Locator): Promise<void> {
  const overflow = await region.evaluate(element => element.scrollHeight - element.clientHeight);
  expect(overflow).toBeGreaterThan(0);
}

for (const viewport of viewports)
  test(`every table step and the preview fit the sheet on ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    test.slow();
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const dialog = await openTableReview(page);
    const steps = dialog.getByRole('list', { name: '가져오기 단계' });

    await dialog.getByRole('combobox', { name: '가맹점 열', exact: true }).selectOption('1');
    await dialog.getByRole('combobox', { name: '이용금액 열', exact: true }).selectOption('2');
    await dialog.getByRole('combobox', { name: '거래 날짜 열', exact: true }).selectOption('3');
    await expect(steps.locator('[aria-current=step]')).toHaveText('2열');
    await expect(dialog.getByRole('table', { name: '읽은 모습' })).toContainText('합성가게1');
    await expectDialogFits(page, dialog);
    await expect(dialog.getByRole('button', { name: '다음', exact: true })).toBeInViewport();

    await nextTableStep(page);
    await dialog
      .getByRole('button', { name: '날짜·금액을 읽을 수 있는 행 선택', exact: true })
      .click();
    await expect(
      dialog.getByText(`${tableRowCount}개 선택 · 0개 제외`, { exact: true }),
    ).toBeVisible();
    await expectDialogFits(page, dialog);
    await expectScrollsInside(dialog.getByRole('group', { name: '표의 행' }));
    await expect(dialog.getByRole('button', { name: '다음', exact: true })).toBeInViewport();

    await nextTableStep(page);
    await approveTableRows(page, { issuer: '시험카드' });
    await expect(dialog.locator('.table-summary')).toContainText(`${tableRowCount}건`);
    await expectDialogFits(page, dialog);
    const preview = dialog.getByRole('button', {
      name: '선택한 행으로 거래 미리보기',
      exact: true,
    });
    await expect(preview).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`approve-${viewport.width}.png`) });

    await preview.click();
    await expect(dialog.locator('.draft')).toHaveCount(tableRowCount);
    await expectDialogFits(page, dialog);
    await expectScrollsInside(dialog.getByRole('group', { name: '가져온 내역', exact: true }));
    const register = dialog.getByRole('button', {
      name: `확인한 내역 ${tableRowCount}건 등록`,
      exact: true,
    });
    await expect(register).toBeInViewport();

    await openPreviewRow(dialog.locator('.draft').first());
    await expectDialogFits(page, dialog);
    await expect(register).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`preview-${viewport.width}.png`) });
  });

test('a preview row reads its amount strictly in won and saves the exact integer', async ({
  page,
}) => {
  const dialog = await openTableReview(page);
  await dialog.getByRole('combobox', { name: '가맹점 열', exact: true }).selectOption('1');
  await dialog.getByRole('combobox', { name: '이용금액 열', exact: true }).selectOption('2');
  await dialog.getByRole('combobox', { name: '거래 날짜 열', exact: true }).selectOption('3');
  await nextTableStep(page);
  await dialog.getByLabel('2행 포함', { exact: true }).check();
  await nextTableStep(page);
  await approveTableRows(page, { issuer: '시험카드' });
  await dialog.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }).click();

  const row = dialog.locator('.draft');
  await expect(row.locator('.draft-summary')).toHaveAttribute('aria-expanded', 'false');
  await expect(row.locator('.draft-summary')).toContainText('1,000원');
  await openPreviewRow(row);
  const amount = row.getByLabel('금액', { exact: true });
  await expect(amount).toHaveValue('1,000');

  await amount.fill('5.000');
  await expect(amount).toHaveAttribute('aria-invalid', 'true');
  await expect(
    row.getByText('금액은 12,345 또는 12345처럼 원 단위 숫자로 입력해 주세요.'),
  ).toBeVisible();
  await expect(row.locator('.draft-summary')).toContainText('금액 없음');

  await amount.fill('1234567');
  await expect(amount).toHaveValue('1234567');
  await amount.blur();
  await expect(amount).toHaveValue('1,234,567');
  await expect(row.locator('.draft-summary')).toContainText('1,234,567원');

  const saved = page.waitForResponse(
    response => response.request().method() === 'POST' && response.url().endsWith('/transactions'),
  );
  await dialog.getByRole('button', { name: '확인한 내역 1건 등록', exact: true }).click();
  expect((await saved).request().postDataJSON().transactions[0].amount).toBe(1_234_567);
});

test('the review keeps its place across steps and tabs, nets refunds and restores kept amounts', async ({
  page,
}) => {
  const dialog = await openTableReview(page);
  await dialog.getByRole('combobox', { name: '가맹점 열', exact: true }).selectOption('1');
  await dialog.getByRole('combobox', { name: '이용금액 열', exact: true }).selectOption('2');
  await dialog.getByRole('combobox', { name: '거래 날짜 열', exact: true }).selectOption('3');
  await nextTableStep(page);
  await dialog.getByLabel('2행 포함', { exact: true }).check();
  await dialog.getByLabel('3행 포함', { exact: true }).check();
  await nextTableStep(page);
  await approveTableRows(page, { issuer: '시험카드' });
  await dialog.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }).click();

  const currentStep = dialog
    .getByRole('list', { name: '가져오기 단계' })
    .locator('[aria-current=step]');
  await expect(currentStep).toHaveText('5확인');
  const heading = dialog.getByRole('heading', { level: 3 }).first();
  await expect(heading).toHaveText('2건 2,001원');
  const rows = dialog.locator('.draft');
  await openPreviewRow(rows.nth(0));
  await rows
    .nth(0)
    .getByRole('combobox', { name: '거래 종류', exact: true })
    .selectOption('refund');
  await expect(heading).toHaveText('2건 1원');

  await dialog.getByRole('button', { name: '원문과 확인 내역 보관', exact: true }).click();
  await openPreviewRow(rows.nth(1));
  const secondAmount = rows.nth(1).getByLabel('금액', { exact: true });
  await secondAmount.fill('9100');
  await secondAmount.blur();
  await expect(secondAmount).toHaveValue('9,100');
  page.once('dialog', prompt => void prompt.accept());
  await dialog.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }).click();
  await openPreviewRow(rows.nth(1));
  await expect(rows.nth(1).getByLabel('금액', { exact: true })).toHaveValue('1,001');

  await dialog.getByRole('button', { name: '이전', exact: true }).click();
  const cardText = dialog.getByLabel('카드 사용 원문', { exact: true });
  await expect(cardText).toBeVisible();
  await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();
  await dialog.getByRole('button', { name: '붙여넣기 · 파일', exact: true }).click();
  await expect(cardText).toBeVisible();
  await dialog.getByRole('button', { name: '읽은 내역 2건 보기', exact: true }).click();
  await expect(dialog.locator('.draft')).toHaveCount(2);
});

for (const viewport of viewports)
  test(`duplicate review compares the two records and fits on ${viewport.name}`, async ({
    page,
    account,
  }, testInfo) => {
    await seedTransactions(page.request, {
      writer: account,
      groupId: account.personalGroupId,
      rows: [{ merchant: '합성 기존 카페', amount: 6000, issuer: '기존카드' }],
    });
    await page.reload();
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();
    await dialog.getByLabel('어디에서', { exact: true }).fill('합성 새 카페');
    await dialog.getByLabel('카드·결제 수단', { exact: true }).fill('새카드');
    await dialog.getByLabel('금액', { exact: true }).fill('6000');
    await dialog.getByRole('button', { name: '기록 저장', exact: true }).click();

    await expect(dialog.getByRole('heading', { name: '같은 결제인지 확인하세요' })).toBeVisible();
    const compare = dialog.locator('.duplicate-compare');
    await expect(compare.getByRole('columnheader')).toHaveText(['새 기록', '기존 기록']);
    await expect(compare.getByRole('img', { name: '다름' })).toHaveCount(3);
    const choices = dialog.getByRole('radiogroup', { name: '중복 처리' });
    await expect(choices.getByRole('radio')).toHaveCount(2);
    const save = dialog.getByRole('button', { name: '중복 확인 후 저장', exact: true });
    await expect(save).toBeDisabled();
    await expectDialogFits(page, dialog);
    await expect(save).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`duplicate-${viewport.width}.png`) });

    await choices.getByRole('radio', { name: '별도 결제 · 새로 기록', exact: true }).check();
    await save.click();
    await expect(dialog).toHaveCount(0);
    const rows = await (
      await page.request.get(`/api/groups/${account.personalGroupId}/transactions`)
    ).json();
    expect(rows.map((row: { amount: number }) => row.amount)).toEqual([6000, 6000]);
  });
