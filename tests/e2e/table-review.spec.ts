import { suggestEveryCategoryAsOther } from './helpers/category-suggestions';
import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { approveTableRows, nextTableStep } from './helpers/import-steps';

test('confirmed table columns preserve original amount, exclude summary and persist once', async ({
  page,
}, testInfo) => {
  test.setTimeout(240000);
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('표 확인 시험');

  await page
    .getByLabel('이메일', { exact: true })
    .fill(`table-${crypto.randomUUID()}@example.test`);

  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  const raw = '가맹점,결제원금,이용일,이용금액\n가게,1000,08.01,"3,000"\n합계,1000,,3000';
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'synthetic-table.csv', mimeType: 'text/csv', buffer: Buffer.from(raw) });

  const bodies: string[] = [];

  page.on('request', request => {
    const body = request.postData();
    if (body) bodies.push(body);
  });

  await page.getByRole('button', { name: '표 구조 확인', exact: true }).click();
  await suggestEveryCategoryAsOther(page);

  // The real Jev's pick is not asserted: 결제원금 is a decoy, and the review below sets every column by hand.
  const columnSuggestion = page.waitForResponse('**/api/extraction/columns', { timeout: 120000 });
  await page.getByRole('button', { name: '열 제안받기', exact: true }).click();
  await columnSuggestion;
  await expect(page.getByRole('combobox', { name: '이용금액 열', exact: true })).toBeEnabled();

  await page.getByRole('combobox', { name: '가맹점 열', exact: true }).selectOption('1');
  await page.getByRole('combobox', { name: '이용금액 열', exact: true }).selectOption('4');
  await page.getByRole('combobox', { name: '거래 날짜 열', exact: true }).selectOption('3');

  await expect(page.getByRole('button', { name: '다음', exact: true })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await page.getByLabel('연도가 없는 날짜에 적용할 연도', { exact: true }).fill('2026');
  await expect(page.getByRole('table', { name: '읽은 모습' })).toContainText('3,000원');
  const suggestionNotice = page.getByText(/열을 제안했어요|거래 열을 제안하지 못했어요/);
  await expect(suggestionNotice).toBeVisible();
  await nextTableStep(page);
  await expect(page.getByLabel('3행 포함', { exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '날짜·금액을 읽을 수 있는 행 선택', exact: true }).click();

  await expect(page.getByLabel('2행 포함', { exact: true })).toBeChecked();
  await expect(page.getByLabel('3행 포함', { exact: true })).toBeDisabled();
  await nextTableStep(page);
  await expect(suggestionNotice).toHaveCount(0);

  await expect(
    page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }),
  ).toBeDisabled();
  await approveTableRows(page, { issuer: '시험카드' });
  if (testInfo.config.metadata.compiled)
    await page.screenshot({ path: `reports/table-review-${testInfo.project.name}.png` });
  await page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }).click();

  await expect(page.locator('.draft')).toHaveCount(1);
  await expect(page.getByLabel('금액', { exact: true })).toHaveValue('3,000');

  await page.getByRole('button', { name: '확인한 내역 1건 등록', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const me = await (await page.request.get('/api/me')).json();
  const rows = await (await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json();

  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    amount: 3000,
    date: '2026-08-01',
    issuer: '시험카드',
    source: 'file',
  });

  expect(
    bodies.some(
      body => body.includes('sourceExcerpt') || body.includes('가맹점,결제원금,이용일,이용금액'),
    ),
  ).toBe(false);

  await page.reload();
  const restored = await (
    await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)
  ).json();
  expect(restored).toHaveLength(1);
});
