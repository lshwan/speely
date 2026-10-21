import { test, expect } from '@playwright/test';
import { submitRegistration } from './helpers/registration';

test('confirmed table columns preserve original amount, exclude summary and persist once', async ({
  page,
}, testInfo) => {
  const real = process.env.SPEELY_REAL_JEV === '1';

  await page.goto('/');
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
  await page.getByLabel('가맹점 이름으로 Jev 분류 제안 받기', { exact: true }).uncheck();

  if (!real)
    await page.route('**/api/extraction/columns', async route => {
      expect(route.request().postDataJSON()).toEqual({
        headers: ['가맹점', '결제원금', '이용일', '이용금액'],
      });
      await route.fulfill({
        json: {
          model: 'jev-1.14.0',
          mapping: { merchantColumn: 1, amountColumn: 4, dateColumn: 3 },
        },
      });
    });

  await page.getByRole('button', { name: 'Jev로 열 제안', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '이용금액 열', exact: true })).toHaveValue('4', {
    timeout: real ? 30000 : 5000,
  });
  await expect(page.getByRole('combobox', { name: '가맹점 열', exact: true })).toHaveValue('1');

  await page.getByRole('combobox', { name: '가맹점 열', exact: true }).selectOption('1');
  await page.getByRole('combobox', { name: '이용금액 열', exact: true }).selectOption('4');
  await page.getByRole('combobox', { name: '거래 날짜 열', exact: true }).selectOption('3');

  await expect(page.getByLabel('2행 포함', { exact: true })).toBeDisabled();
  await page.getByLabel('연도가 없는 날짜에 적용할 연도', { exact: true }).fill('2026');
  await page.getByLabel('이 표의 카드사', { exact: true }).fill('시험카드');
  await page
    .getByRole('combobox', { name: '선택한 행의 거래 종류', exact: true })
    .selectOption('purchase');
  await page.getByRole('button', { name: '날짜·금액을 읽을 수 있는 행 선택', exact: true }).click();

  await expect(page.getByLabel('2행 포함', { exact: true })).toBeChecked();
  await expect(page.getByLabel('3행 포함', { exact: true })).toBeDisabled();

  await expect(
    page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }),
  ).toBeDisabled();
  await page
    .getByLabel('선택·제외한 행, 이용금액, 날짜, 원화 및 거래 종류·할부개월을 확인했습니다.', {
      exact: true,
    })
    .check();
  if (testInfo.config.metadata.compiled)
    await page.screenshot({ path: `reports/table-review-${testInfo.project.name}.png` });
  await page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }).click();

  await expect(page.locator('.draft')).toHaveCount(1);
  await expect(page.getByLabel('금액', { exact: true })).toHaveValue('3000');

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
