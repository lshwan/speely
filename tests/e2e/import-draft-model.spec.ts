import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { openPreviewRows } from './helpers/import-steps';

const encoding = process.env.SPEELY_CSV_ENCODING ?? 'utf8';

if (!['utf8', 'utf16le'].includes(encoding)) throw new Error('Unknown CSV test encoding');

test(`real Jev import draft preserves source and corrected review after reload`, async ({
  page,
}) => {
  test.setTimeout(420000);
  // The home total counts the current month; the CSV rows are dated 2026-09-09.
  await page.clock.setFixedTime(new Date('2026-09-20T12:00:00+09:00'));
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('CSV Jev 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`csv-jev-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);
  const raw =
    '카드사,가맹점,금액,날짜,시간,구분,할부,통화\r\n삼성카드,다정카페,"5,000원",2026-09-09,12:30,승인,일시불,KRW\r\n삼성카드,다정카페,"2,000원",2026-09-09,13:00,부분취소,일시불,KRW';

  const bodies: string[] = [];

  // Card text may leave the device only to be read by Jev; every other request must not carry it.
  page.on('request', request => {
    const body = request.postData();
    if (body && new URL(request.url()).pathname !== '/api/extraction/read') bodies.push(body);
  });

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetic-payments.csv',
    mimeType: 'text/csv',
    buffer:
      encoding === 'utf16le'
        ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(raw, 'utf16le')])
        : Buffer.from(raw),
  });

  await page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();
  await expect(page.locator('.drafts').or(page.getByRole('dialog').getByRole('alert'))).toBeVisible(
    { timeout: 360000 },
  );

  await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.draft')).toHaveCount(2);

  await openPreviewRows(page);
  for (const [index, amount, kind] of [
    [0, '5,000', 'purchase'],
    [1, '2,000', 'refund'],
  ] as const) {
    const row = page.locator('.draft').nth(index);
    await expect(row.getByLabel('가맹점', { exact: true })).toHaveValue('다정카페');
    await expect(row.getByLabel('금액', { exact: true })).toHaveValue(amount);
    await expect(row.getByRole('combobox', { name: '거래 종류', exact: true })).toHaveValue(kind);
  }

  await page.locator('.draft').nth(0).getByLabel('금액', { exact: true }).fill('5100');
  await page.getByRole('button', { name: '원문과 확인 내역 보관', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('암호화해 보관했어요');
  await page.reload();
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }).click();
  await expect(page.locator('.draft')).toHaveCount(2);
  await expect(page.locator('.draft').nth(0).getByLabel('금액', { exact: true })).toHaveValue(
    '5,100',
  );
  await expect(page.locator('.draft').nth(1).getByLabel('금액', { exact: true })).toHaveValue(
    '2,000',
  );
  await page.getByRole('button', { name: '이전', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '카드 사용 원문', exact: true })).toHaveValue(
    raw.replaceAll('\r\n', '\n'),
  );
  await page.getByRole('button', { name: '읽은 내역 2건 보기', exact: true }).click();
  await page.getByRole('button', { name: '확인한 내역 2건 등록', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const me = await (await page.request.get('/api/me')).json();
  const rows = await (await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json();
  expect(rows).toHaveLength(2);
  expect(rows.every((row: { source: string }) => row.source === 'file')).toBe(true);
  expect(
    rows.reduce(
      (sum: number, row: { amount: number; kind: string }) =>
        sum + (row.kind === 'refund' ? -row.amount : row.amount),
      0,
    ),
  ).toBe(3100);

  const containsSource = (value: unknown): boolean => {
    if (typeof value === 'string')
      return value.includes('카드사,가맹점,금액') || value.includes(raw);
    if (Array.isArray(value)) return value.some(containsSource);

    if (value && typeof value === 'object')
      return Object.entries(value).some(
        ([key, item]) => key === 'sourceExcerpt' || containsSource(item),
      );

    return false;
  };

  expect(
    bodies.some(body => {
      try {
        return containsSource(JSON.parse(body));
      } catch {
        return containsSource(body);
      }
    }),
  ).toBe(false);

  await page.reload();
  await expect(page.locator('.big-money')).toContainText('3,100');

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await expect(
    page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
  await page.screenshot({ path: `reports/import-draft-model-${test.info().project.name}.png` });
});
