import { suggestEveryCategoryAsOther } from './helpers/category-suggestions';
import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import {
  approveTableRows,
  nextTableStep,
  openBulkTools,
  openPreviewRow,
} from './helpers/import-steps';

test('bulk issuer edits preserve individual corrections, local draft and original source', async ({
  page,
}, testInfo) => {
  // Explicit column confirmation, no model execution or extraction-quality claim.
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('카드사 일괄 수정 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`bulk-issuer-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  const raw = '가맹점,이용금액,이용일\n합성카페,3000,2026-08-01\n합성식당,11000,2026-08-02';

  const bodies: string[] = [];

  page.on('request', request => {
    const body = request.postData();
    if (body) bodies.push(body);
  });

  await page.getByLabel('카드 사용 원문', { exact: true }).fill(raw);
  await page.getByRole('button', { name: '표 구조 확인', exact: true }).click();
  await suggestEveryCategoryAsOther(page);
  await page.getByRole('combobox', { name: '가맹점 열', exact: true }).selectOption('1');
  await page.getByRole('combobox', { name: '이용금액 열', exact: true }).selectOption('2');
  await page.getByRole('combobox', { name: '거래 날짜 열', exact: true }).selectOption('3');
  await nextTableStep(page);
  await page.getByRole('button', { name: '날짜·금액을 읽을 수 있는 행 선택', exact: true }).click();
  await nextTableStep(page);
  await approveTableRows(page, { issuer: '확인 전 카드사' });
  await page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }).click();

  const rows = page.locator('.draft');
  await expect(rows).toHaveCount(2);

  if (testInfo.project.name === 'mobile') {
    const undersized = await page
      .getByRole('dialog')
      .locator('button:visible')
      .evaluateAll(buttons =>
        buttons
          .filter(button => {
            const rect = button.getBoundingClientRect();
            return rect.width < 44 || rect.height < 44;
          })
          .map(button => button.getAttribute('aria-label') ?? button.textContent),
      );

    expect(undersized, 'Import actions must remain easy to tap on a phone').toEqual([]);
  }

  const bulk = page.getByLabel('적용할 카드사', { exact: true });
  const apply = page.getByRole('button', { name: '미리보기 2건의 카드사 변경', exact: true });

  await openBulkTools(page);
  await expect(apply).toBeDisabled();
  await bulk.fill('   ');
  await expect(apply).toBeDisabled();

  await bulk.fill('  하나카드  ');
  await expect(rows.nth(0).getByLabel('카드사', { exact: true })).toHaveValue('확인 전 카드사');
  await apply.click();
  for (const row of await rows.all())
    await expect(row.getByLabel('카드사', { exact: true })).toHaveValue('하나카드');
  await openPreviewRow(rows.nth(1));
  await rows.nth(1).getByLabel('카드사', { exact: true }).fill('우리카드');
  await page.screenshot({ path: `reports/import-bulk-issuer-${testInfo.project.name}.png` });
  await page.getByRole('button', { name: '원문과 확인 내역 보관', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('암호화해 보관했어요');

  await page.reload();
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

  await page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }).click();
  await expect(bulk).toHaveValue('');
  await expect(rows.nth(0).getByLabel('카드사', { exact: true })).toHaveValue('하나카드');
  await expect(rows.nth(1).getByLabel('카드사', { exact: true })).toHaveValue('우리카드');
  await page.getByRole('button', { name: '이전', exact: true }).click();
  await expect(page.getByLabel('카드 사용 원문', { exact: true })).toHaveValue(raw);
  await page.getByRole('button', { name: '읽은 내역 2건 보기', exact: true }).click();
  await page.getByRole('button', { name: '확인한 내역 2건 등록', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const me = await (await page.request.get('/api/me')).json();
  const saved = await (
    await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)
  ).json();
  expect(saved).toHaveLength(2);

  expect(saved).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ merchant: '합성카페', amount: 3000, issuer: '하나카드' }),
      expect.objectContaining({ merchant: '합성식당', amount: 11000, issuer: '우리카드' }),
    ]),
  );

  expect(saved.reduce((total: number, row: { amount: number }) => total + row.amount, 0)).toBe(
    14000,
  );
  expect(
    bodies.some(body => body.includes('sourceExcerpt') || body.includes('가맹점,이용금액,이용일')),
  ).toBe(false);
});
