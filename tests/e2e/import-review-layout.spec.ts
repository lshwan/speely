import { test as base, expect, type Locator, type Page } from '@playwright/test';
import {
  registerSyntheticAccount,
  seedTransactions,
  type SyntheticAccount,
} from './helpers/ledger-accounts';
import {
  approveTableRows,
  expectDialogFits,
  expectUncovered,
  nextTableStep,
  openBulkTools,
  openPreviewRow,
} from './helpers/import-steps';
import { extractedRow, routeJevExtraction } from './helpers/jev-extraction';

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

const pastedRowCount = 12;

/** Five-digit amounts and two-digit names, so no line's amount or merchant is part of another's. */
function pastedAmountWon(row: number): number {
  return 10_000 + row * 1000;
}

function pastedMerchant(row: number): string {
  return `합성식당${String(row + 1).padStart(2, '0')}`;
}

/** Card notifications the read turns into drafts, one the app cannot read an amount from and one it skips. */
const pastedLines = [
  ...Array.from(
    { length: pastedRowCount },
    (_, row) => `시험카드 승인 ${pastedAmountWon(row)}원 2026-12-04 12:00 ${pastedMerchant(row)}`,
  ),
  '시험카드 승인 USD 12.99 2026-12-04 09:00 해외가게',
  '시험카드 승인 0원 2026-12-03 11:00 공짜가게',
];

/** The drafts' net when every amount reads: 10,000 + 11,000 + … + 21,000 won. */
const pastedTotalWon = 186_000;

async function openPasteReview(page: Page): Promise<Locator> {
  const readable = Array.from({ length: pastedRowCount }, (_, row) =>
    extractedRow({
      issuer: '시험카드',
      merchant: pastedMerchant(row),
      amount: pastedAmountWon(row),
      amountText: `${pastedAmountWon(row)}원`,
      date: '2026-12-04',
      time: '12:00',
    }),
  );
  const foreign = extractedRow({
    issuer: '시험카드',
    merchant: '해외가게',
    amount: 1,
    amountText: '',
    date: '2026-12-04',
    time: '09:00',
  });
  await routeJevExtraction(page, () => ({
    status: 200,
    transactions: [
      ...readable,
      {
        ...foreign,
        amount: null,
        currency: null,
        evidence: { ...foreign.evidence, amount: null },
        issues: ['amount:missing', 'currency:review'],
      },
    ],
  }));
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('카드 사용 원문', { exact: true }).fill(pastedLines.join('\n'));
  await dialog.getByRole('button', { name: '내역 읽기', exact: true }).click();
  await expect(dialog.locator('.draft')).toHaveCount(pastedRowCount + 1);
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

const reviewViewports = viewports.filter(viewport => viewport.name !== 'tablet landscape');

for (const viewport of reviewViewports)
  test(`the read drafts keep most of the sheet with every block above them open on ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const dialog = await openPasteReview(page);
    await openBulkTools(page);
    await dialog.getByText('읽지 않은 줄 1', { exact: true }).click();
    await dialog.getByRole('button', { name: `확인한 내역 ${pastedRowCount + 1}건 등록` }).click();
    await expect(dialog.getByRole('alert').filter({ hasText: '확인이 필요한 내역' })).toBeVisible();
    await expectDialogFits(page, dialog);

    const list = dialog.getByRole('group', { name: '가져온 내역', exact: true });
    const listHeight = await list.evaluate(element => element.clientHeight);
    const sheetHeight = await dialog.evaluate(element => element.clientHeight);
    expect(listHeight / sheetHeight).toBeGreaterThanOrEqual(0.5);

    const foreign = dialog
      .locator('.draft')
      .filter({ has: page.locator('.draft-merchant', { hasText: '해외가게' }) });
    const category = foreign.getByRole('combobox', { name: '카테고리', exact: true });
    await category.scrollIntoViewIfNeeded();
    await expect(category).toBeInViewport();
    const summary = await foreign.locator('.draft-summary').boundingBox();
    const listBox = await list.boundingBox();
    if (!summary || !listBox) throw new Error('The open draft or its list has no box.');
    expect(summary.y).toBeGreaterThanOrEqual(listBox.y - 1);

    const merchant = foreign.getByLabel('가맹점', { exact: true });
    await foreign
      .getByRole('button', { name: '이 내역 제외', exact: true })
      .evaluate(exclude => exclude.scrollIntoView({ block: 'start' }));
    await expect(merchant).not.toBeInViewport();
    // WebKit brings a focused field only to the list's nearest edge (Chromium centres it).
    await merchant.evaluate(field => field.scrollIntoView({ block: 'nearest' }));
    await expectUncovered(merchant);
    await page.screenshot({ path: testInfo.outputPath(`paste-review-${viewport.width}.png`) });
  });

/** The draft list's share of a phone sheet once a refused save shows its alert; the stacked alert left 0.52. */
const refusedSaveListShare = 0.54;

test('a refused save keeps the alert to one row on a phone, its action beside the message', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = await openPasteReview(page);
  const first = dialog.locator('.draft').first();
  await openPreviewRow(first);
  await first.getByLabel('가맹점', { exact: true }).fill('');
  await first.getByLabel('카드사', { exact: true }).fill('');
  await dialog.getByRole('button', { name: `확인한 내역 ${pastedRowCount + 1}건 등록` }).click();

  const alert = dialog.getByRole('alert').filter({ hasText: '확인이 필요한 내역' });
  await expect(alert).toHaveText(
    '확인이 필요한 내역 2건 · 가맹점, 카드사, 금액, 통화첫 내역으로 이동',
  );
  await expectDialogFits(page, dialog);
  const list = dialog.getByRole('group', { name: '가져온 내역', exact: true });
  const listHeight = await list.evaluate(element => element.clientHeight);
  const sheetHeight = await dialog.evaluate(element => element.clientHeight);
  expect(listHeight / sheetHeight).toBeGreaterThanOrEqual(refusedSaveListShare);

  const showFirst = alert.getByRole('button', { name: '첫 내역으로 이동', exact: true });
  const message = await alert.locator('span').boundingBox();
  const action = await showFirst.boundingBox();
  if (!message || !action) throw new Error('The alert message or its action has no box.');
  expect(action.y).toBeLessThan(message.y + message.height);
  expect(action.y + action.height).toBeGreaterThan(message.y);

  await expectUncovered(showFirst);
  await first.locator('.draft-summary').click();
  await showFirst.click();
  await expect(first.getByLabel('가맹점', { exact: true })).toBeFocused();
  await expect(first.getByLabel('가맹점', { exact: true })).toBeInViewport();
});

test('a draft without a readable amount is shown empty and left out of the total, which says so', async ({
  page,
}) => {
  const dialog = await openPasteReview(page);
  const heading = dialog.getByRole('heading', { level: 3 }).first();
  const foreign = dialog
    .locator('.draft')
    .filter({ has: page.locator('.draft-merchant', { hasText: '해외가게' }) });
  const foreignAmount = foreign.getByLabel('금액', { exact: true });

  await expect(heading).toHaveText(
    `${pastedRowCount + 1}건 ${pastedTotalWon.toLocaleString('ko-KR')}원 합계 제외 1건`,
  );
  await openPreviewRow(foreign);
  await expect(foreignAmount).toHaveValue('');
  await expect(foreignAmount).not.toHaveAttribute('placeholder', '0');
  await expect(foreignAmount).toHaveAttribute('aria-invalid', 'true');

  await foreignAmount.fill('5000');
  await expect(heading).toHaveText(
    `${pastedRowCount + 1}건 ${pastedTotalWon.toLocaleString('ko-KR')}원 합계 제외 1건`,
  );
  await foreign.getByRole('combobox', { name: '통화', exact: true }).selectOption('KRW');
  await expect(heading).toHaveText(
    `${pastedRowCount + 1}건 ${(pastedTotalWon + 5000).toLocaleString('ko-KR')}원`,
  );

  const first = dialog.locator('.draft').first();
  await openPreviewRow(first);
  await first.getByLabel('금액', { exact: true }).fill('99999999999999999999');
  await expect(first.getByText('금액은 1,000,000,000원까지 입력할 수 있어요.')).toBeVisible();
  await expect(heading).toHaveText(
    `${pastedRowCount + 1}건 ${(pastedTotalWon + 5000 - pastedAmountWon(0)).toLocaleString('ko-KR')}원 합계 제외 1건`,
  );
});

test('a draft with a guessed year and thin evidence shows each note on its own line', async ({
  page,
}) => {
  const read = extractedRow({
    issuer: '시험카드',
    merchant: '큰가게',
    amount: 9_999,
    amountText: '9,999원',
    date: '12/09',
    time: '23:59',
  });
  await routeJevExtraction(page, () => ({
    status: 200,
    transactions: [{ ...read, date: null }],
  }));
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByLabel('카드 사용 원문', { exact: true })
    .fill('시험카드 9,999원 12/09 23:59 큰가게');
  await dialog.getByRole('button', { name: '내역 읽기', exact: true }).click();
  const draft = dialog.locator('.draft');
  await openPreviewRow(draft);

  const yearNote = draft.getByText('연도 추정 · 원문 12/09', { exact: true });
  const evidenceNote = draft.getByText(/^원문 근거가 부족한 값이 있어요/);
  await evidenceNote.scrollIntoViewIfNeeded();
  const yearBox = await yearNote.boundingBox();
  const evidenceBox = await evidenceNote.boundingBox();
  expect(yearBox).not.toBeNull();
  expect(evidenceBox).not.toBeNull();
  expect(evidenceBox?.y ?? 0).toBeGreaterThanOrEqual((yearBox?.y ?? 0) + (yearBox?.height ?? 0));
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
  await expect(amount).toHaveAccessibleDescription(
    '금액은 12,345 또는 12345처럼 원 단위 숫자로 입력해 주세요.',
  );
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

test('duplicate review names each side by its place when one paste repeats a line', async ({
  page,
  account,
}) => {
  const repeatedLine = '시험카드 승인 12,500원 2026-12-04 12:34 합성반복식당';
  const repeatedRow = extractedRow({
    issuer: '시험카드',
    merchant: '합성반복식당',
    amount: 12_500,
    amountText: '12,500원',
    date: '2026-12-04',
    time: '12:34',
  });
  await routeJevExtraction(page, () => ({
    status: 200,
    transactions: [repeatedRow, repeatedRow],
  }));
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByLabel('카드 사용 원문', { exact: true })
    .fill([repeatedLine, repeatedLine].join('\n'));
  await dialog.getByRole('button', { name: '내역 읽기', exact: true }).click();
  await expect(dialog.locator('.draft')).toHaveCount(2);
  await dialog.getByRole('button', { name: '확인한 내역 2건 등록', exact: true }).click();

  await expect(dialog.getByRole('heading', { name: '같은 결제인지 확인하세요' })).toBeVisible();
  const compare = dialog.locator('.duplicate-compare');
  await expect(compare.getByRole('columnheader')).toHaveText(['2번째 내역', '1번째 내역']);
  const choices = dialog.getByRole('radiogroup', { name: '중복 처리' });
  await choices
    .getByRole('radio', { name: '같은 결제 · 합성반복식당 (1번째 내역)', exact: true })
    .check();
  await dialog.getByRole('button', { name: '중복 확인 후 저장', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const rows = await (
    await page.request.get(`/api/groups/${account.personalGroupId}/transactions`)
  ).json();
  expect(rows.map((row: { amount: number }) => row.amount)).toEqual([12_500]);
});
