import { suggestEveryCategoryAsOther } from './helpers/category-suggestions';
import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import {
  approveTableRows,
  nextTableStep,
  openPreviewRows,
  tableApprovalLabel,
} from './helpers/import-steps';

test('mixed-sign table selection keeps signs, refuses mixed amounts and pages the chosen sign', async ({
  page,
}) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('부호 선택 시험');

  await page.getByLabel('이메일', { exact: true }).fill(`sign-${crypto.randomUUID()}@example.test`);

  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  const raw = [
    '가맹점,이용금액,거래일자',
    '소비상점,9000,2026-09-01',
    ...Array.from({ length: 102 }, (_, i) => `환불상점${i + 1},-${i + 1},2026-09-02`),
    '합계,-5253,',
  ].join('\n');
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'mixed.csv', mimeType: 'text/csv', buffer: Buffer.from(raw) });
  await page.getByRole('button', { name: '표 구조 확인', exact: true }).click();
  await suggestEveryCategoryAsOther(page);

  for (const [label, value] of [
    ['가맹점 열', '1'],
    ['이용금액 열', '2'],
    ['거래 날짜 열', '3'],
  ])
    await page.getByRole('combobox', { name: label, exact: true }).selectOption(value);

  await nextTableStep(page);
  const sign = page.getByRole('combobox', { name: '금액 부호별 행 선택', exact: true });
  const kind = page.getByRole('combobox', { name: '선택한 행의 거래 종류', exact: true });
  const confirm = page.getByLabel(tableApprovalLabel, { exact: true });
  const apply = page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true });
  const blockedReason = page.locator('.action-reason');

  await sign.selectOption('positive');
  await expect(page.getByLabel('2행 포함', { exact: true })).toBeChecked();
  await expect(page.getByLabel('3행 포함', { exact: true })).not.toBeChecked();
  await expect(
    page.getByText('1개 선택 · 102개 제외 · 읽지 못한 행 1개', { exact: true }),
  ).toBeVisible();

  await nextTableStep(page);
  await expect(page.locator('.table-summary')).toContainText('9,000원');
  await approveTableRows(page, { issuer: '시험카드' });
  await expect(apply).toBeEnabled();
  await kind.selectOption('refund');
  await expect(page.locator('.table-summary')).toContainText('-9,000원');
  await kind.selectOption('purchase');
  await expect(page.locator('.table-summary')).toContainText('9,000원');
  await page.getByRole('button', { name: '이전', exact: true }).click();

  await sign.selectOption('all');
  await expect(page.getByLabel('2행 포함', { exact: true })).toBeChecked();
  await expect(page.getByLabel('3행 포함', { exact: true })).toBeChecked();
  await expect(
    page.getByText('100개 선택 · 3개 제외 · 읽지 못한 행 1개', { exact: true }),
  ).toBeVisible();

  await nextTableStep(page);
  await expect(page.locator('.table-summary')).toHaveText(
    '100건13,950원원화 · 3개 제외 · 읽지 못한 행 1개',
  );
  await expect(blockedReason).toHaveText(
    '양수·음수 금액은 함께 가져올 수 없어요 · 선택 해제할 행: 3, 4, 5, 6, 7 외 94개',
  );
  await expect(apply).toBeDisabled();
  await kind.selectOption('refund');
  await expect(page.locator('.table-summary')).toContainText('-13,950원');
  await expect(blockedReason).toHaveText(
    '양수·음수 금액은 함께 가져올 수 없어요 · 선택 해제할 행: 2',
  );
  await expect(apply).toBeDisabled();
  await page.getByRole('button', { name: '이전', exact: true }).click();

  await sign.selectOption('negative');
  await expect(page.getByLabel('2행 포함', { exact: true })).not.toBeChecked();
  await expect(page.getByLabel('3행 포함', { exact: true })).toBeChecked();

  await expect(page.getByLabel('104행 포함', { exact: true })).not.toBeChecked();
  await page.getByRole('combobox', { name: '다른 행 묶음 선택', exact: true }).selectOption('100');
  await expect(page.getByLabel('3행 포함', { exact: true })).not.toBeChecked();

  await expect(page.getByLabel('103행 포함', { exact: true })).toBeChecked();
  await expect(page.getByLabel('104행 포함', { exact: true })).toBeChecked();

  await expect(page.getByLabel('105행 포함', { exact: true })).toBeDisabled();

  await nextTableStep(page);
  await expect(page.locator('.table-summary')).toContainText('-203원');
  await kind.selectOption('purchase');
  await confirm.check();
  await expect(blockedReason).toHaveText(
    '음수 금액은 취소·환불 여부를 확인하고 별도로 가져오세요.',
  );
  await expect(apply).toBeDisabled();

  await kind.selectOption('refund');
  await expect(confirm).not.toBeChecked();
  await expect(apply).toBeDisabled();
  await confirm.check();

  await page.screenshot({ path: `reports/table-sign-${test.info().project.name}.png` });

  await apply.click();
  await expect(page.locator('.draft')).toHaveCount(2);

  await expect(page.getByLabel('금액', { exact: true }).nth(0)).toHaveValue('101');
  await expect(page.getByLabel('금액', { exact: true }).nth(1)).toHaveValue('102');

  await openPreviewRows(page);
  await expect(page.getByRole('combobox', { name: '거래 종류', exact: true }).nth(0)).toHaveValue(
    'refund',
  );
  await expect(page.getByRole('combobox', { name: '거래 종류', exact: true }).nth(1)).toHaveValue(
    'refund',
  );

  await page.getByRole('button', { name: '이전', exact: true }).click();
  await expect(page.getByLabel('카드 사용 원문', { exact: true })).toHaveValue(raw);

  const me = await (await page.request.get('/api/me')).json();
  const rows = await (await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json();
  expect(rows).toHaveLength(0);
});
