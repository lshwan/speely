import { suggestEveryCategoryAsOther } from './helpers/category-suggestions';
import { test, expect } from '@playwright/test';
import { utils, write } from 'xlsx';
import { submitRegistration, showSignUp } from './helpers/registration';

test('Excel worker preserves all amount columns locally and a rejected file keeps the source', async ({
  page,
}, testInfo) => {
  await page.goto('/');

  if (testInfo.config.metadata.compiled) {
    await expect(page.locator('script[type=module]')).toHaveAttribute('src', /^\/assets\//);
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  }

  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('엑셀 시험');
  await page.getByLabel('이메일', { exact: true }).fill(`xlsx-${crypto.randomUUID()}@example.test`);

  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

  const book = utils.book_new();
  utils.book_append_sheet(
    book,
    utils.aoa_to_sheet([
      ['가맹점', '이용금액', '결제원금'],
      ['PRIVATE_SYNTHETIC_MERCHANT', 30000, 10000],
    ]),
    '명세서',
  );

  const bodies: string[] = [];

  page.on('request', request => {
    const body = request.postData();
    if (body) bodies.push(body);
  });

  const source = page.getByLabel('카드 사용 원문');

  for (const type of ['xls', 'xlsx'] as const) {
    await page.locator('input[type=file]').setInputFiles({
      name: `synthetic.${type}`,
      mimeType: 'application/octet-stream',
      buffer: write(book, { type: 'buffer', bookType: type }),
    });

    await expect(source).toHaveValue(
      '"가맹점","이용금액","결제원금"\n"PRIVATE_SYNTHETIC_MERCHANT","30000","10000"',
    );
    await expect(page.getByRole('heading', { name: '표를 한 번 확인하고 가져오기' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Jev로 열 제안', exact: true })).toBeEnabled();
  }

  await page.locator('input[type=file]').setInputFiles({
    name: 'invalid.xlsx',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('invalid workbook'),
  });
  await expect(page.getByRole('alert')).toContainText('이 엑셀 형식을 읽을 수 없어요');
  await expect(source).toHaveValue(/PRIVATE_SYNTHETIC_MERCHANT/);
  expect(bodies.some(body => body.includes('PRIVATE_SYNTHETIC_MERCHANT'))).toBe(false);

  if (testInfo.config.metadata.compiled)
    await page.screenshot({
      path: `reports/compiled-file-${testInfo.project.name}.png`,
      fullPage: true,
    });
});

test('statement workbook draft restores table review and never restores unchecked row selections', async ({
  page,
}) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('명세서 초안');

  await page
    .getByLabel('이메일', { exact: true })
    .fill(`statement-draft-${crypto.randomUUID()}@example.test`);

  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  const open = () =>
    page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await open();

  const book = utils.book_new();

  utils.book_append_sheet(
    book,
    utils.aoa_to_sheet([
      ['', '', '', ''],
      ['명세서'],
      ['결제정보', '출금일', '결제금액'],
      ['시험계좌', '2026-09-01', 1000],
      ['거래일자', '가맹점명', '이용금액', '결제원금'],
      ['2026-08-01', '비공개 합성 가게', 3000, 1000],
    ]),
    '명세서',
  );

  await page.locator('input[type=file]').setInputFiles({
    name: 'statement.xls',
    mimeType: 'application/vnd.ms-excel',
    buffer: write(book, { type: 'buffer', bookType: 'xls' }),
  });

  await expect(page.getByRole('combobox', { name: '열 제목이 있는 행', exact: true })).toHaveValue(
    '4',
  );
  await page.getByRole('combobox', { name: '가맹점 열', exact: true }).selectOption('2');
  await page.getByRole('combobox', { name: '이용금액 열', exact: true }).selectOption('3');
  await page.getByRole('combobox', { name: '거래 날짜 열', exact: true }).selectOption('1');
  await page.getByRole('button', { name: '날짜·금액을 읽을 수 있는 행 선택', exact: true }).click();
  await expect(page.getByLabel('6행 포함', { exact: true })).toBeChecked();
  const source = await page.getByLabel('카드 사용 원문', { exact: true }).inputValue();
  await page.getByRole('button', { name: '원문과 확인 내역 보관', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('암호화해 보관했어요');

  await page.reload();
  await open();
  await page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }).click();

  await expect(page.getByLabel('카드 사용 원문', { exact: true })).toHaveValue(source);
  await expect(page.getByRole('combobox', { name: '열 제목이 있는 행', exact: true })).toHaveValue(
    '4',
  );
  await expect(page.getByRole('combobox', { name: '이용금액 열', exact: true })).toHaveValue('0');
  await expect(
    page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }),
  ).toBeDisabled();
  await expect(page.locator('.draft')).toHaveCount(0);
  await page.getByLabel('카드 사용 원문', { exact: true }).fill('새로운 문자 원문');
  await expect(page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true })).toBeVisible();
  const me = await (await page.request.get('/api/me')).json();
  expect(
    await (await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json(),
  ).toEqual([]);
});

for (const selection of ['manual', 'last-batch'] as const)
  test(`large workbook selection ${selection} preserves exact preview rows`, async ({ page }) => {
    await page.goto('/');
    await showSignUp(page);
    await page.getByLabel('이름', { exact: true }).fill('대량 표 확인');

    await page
      .getByLabel('이메일', { exact: true })
      .fill(`statement-limit-${crypto.randomUUID()}@example.test`);

    await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
    await submitRegistration(page);

    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

    const book = utils.book_new();

    utils.book_append_sheet(
      book,
      utils.aoa_to_sheet([
        ['거래일자', '가맹점', '이용금액'],
        ...Array.from({ length: 102 }, (_, i) => ['2026-08-01', `합성가게${i + 1}`, 1000 + i]),
      ]),
      '명세서',
    );

    await page.locator('input[type=file]').setInputFiles({
      name: 'large-statement.xls',
      mimeType: 'application/vnd.ms-excel',
      buffer: write(book, { type: 'buffer', bookType: 'xls' }),
    });

    const review = page.getByRole('region', { name: '표 구조 확인' });
    await page.getByRole('combobox', { name: '가맹점 열', exact: true }).selectOption('2');
    await page.getByRole('combobox', { name: '이용금액 열', exact: true }).selectOption('3');
    await page.getByRole('combobox', { name: '거래 날짜 열', exact: true }).selectOption('1');
    await review
      .getByRole('button', { name: '날짜·금액을 읽을 수 있는 앞의 100개 행 선택', exact: true })
      .click();
    await expect(review.getByText('100개 선택 · 2개 제외', { exact: true })).toBeVisible();
    await expect(review.getByRole('status')).toContainText(
      '나머지 행은 이번 미리보기에 포함되지 않습니다',
    );
    await expect(page.getByLabel('102행 포함', { exact: true })).toBeDisabled();
    await page.getByLabel('2행 포함', { exact: true }).uncheck();
    await expect(page.getByLabel('102행 포함', { exact: true })).toBeEnabled();
    await page.getByLabel('102행 포함', { exact: true }).check();
    await expect(page.getByLabel('103행 포함', { exact: true })).toBeDisabled();
    await page.getByLabel('이 표의 카드사', { exact: true }).fill('합성카드');
    await page
      .getByRole('combobox', { name: '선택한 행의 거래 종류', exact: true })
      .selectOption('purchase');
    await suggestEveryCategoryAsOther(page);
    await page
      .getByLabel('선택·제외한 행, 이용금액, 날짜, 원화 및 거래 종류·할부개월을 확인했습니다.', {
        exact: true,
      })
      .check();

    if (selection === 'last-batch') {
      await page
        .getByRole('combobox', { name: '다른 행 묶음 선택', exact: true })
        .selectOption('100');
      await expect(review.getByText('2개 선택 · 100개 제외', { exact: true })).toBeVisible();
      await expect(page.getByLabel('3행 포함', { exact: true })).not.toBeChecked();
      await expect(page.getByLabel('102행 포함', { exact: true })).toBeChecked();
      await expect(page.getByLabel('103행 포함', { exact: true })).toBeChecked();
      await expect(
        page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }),
      ).toBeDisabled();
      await page
        .getByLabel('선택·제외한 행, 이용금액, 날짜, 원화 및 거래 종류·할부개월을 확인했습니다.', {
          exact: true,
        })
        .check();
    }

    await page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }).click();
    await expect(page.locator('.draft')).toHaveCount(selection === 'manual' ? 100 : 2);
    await expect(page.locator('.draft').first().getByLabel('가맹점', { exact: true })).toHaveValue(
      selection === 'manual' ? '합성가게2' : '합성가게101',
    );
    await expect(page.locator('.draft').last().getByLabel('가맹점', { exact: true })).toHaveValue(
      selection === 'manual' ? '합성가게101' : '합성가게102',
    );
    const me = await (await page.request.get('/api/me')).json();
    expect(
      await (await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json(),
    ).toEqual([]);
  });
