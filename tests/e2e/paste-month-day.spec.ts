import { suggestEveryCategoryAsOther } from './helpers/category-suggestions';
import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { extractedRow, routeJevExtraction } from './helpers/jev-extraction';

const repeated = '[Web발신] 삼성카드 승인 홍*동 12,500원 일시불 12/04 12:34 행복식당';
const pasted = [
  repeated,
  repeated,
  '[Web발신] 신한카드 승인 홍*동 4,800원 일시불 12/04 08:05 모모카페',
  '[Web발신] 신한카드 승인 홍*동 9,999,999,999원 일시불 12/03 10:00 큰가게',
  '[Web발신] 신한카드 승인 홍*동 0원 일시불 12/03 11:00 공짜가게',
];

/** A server row for a notification whose date the text gives as month and day only. */
function monthDayRow(values: { issuer: string; merchant: string; amount: number; time: string }) {
  const row = extractedRow({
    ...values,
    amountText: `${values.amount.toLocaleString('ko-KR')}원`,
    date: '12/04',
    time: values.time,
  });
  return { ...row, date: null, issues: ['date:missing'] };
}

test('a pasted card notification with a month and day gets this year, and every line is accounted for', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-05T03:00:00Z'));
  const happy = monthDayRow({
    issuer: '삼성카드',
    merchant: '행복식당',
    amount: 12500,
    time: '12:34',
  });
  await routeJevExtraction(page, () => ({
    status: 200,
    transactions: [
      happy,
      happy,
      monthDayRow({ issuer: '신한카드', merchant: '모모카페', amount: 4800, time: '08:05' }),
    ],
  }));

  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('월일 붙여넣기');
  await page.getByLabel('이메일', { exact: true }).fill(`md-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await suggestEveryCategoryAsOther(page);
  await page.getByLabel('카드 사용 원문', { exact: true }).fill(pasted.join('\n'));
  await page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();

  const drafts = page.locator('.draft');
  await expect(drafts).toHaveCount(3);
  for (const draft of await drafts.all()) {
    await expect(draft.getByLabel('날짜', { exact: true })).toHaveValue('2026-12-04');
    await expect(draft.getByText('연도 추정 · 원문 12/04')).toBeVisible();
  }
  await expect(drafts.nth(1).getByText('같은 줄 반복 · 중복일 수 있어요')).toBeVisible();
  await expect(drafts.nth(0).getByText('같은 줄 반복')).toHaveCount(0);

  await drafts.nth(2).getByLabel('날짜', { exact: true }).fill('2026-12-03');
  await expect(drafts.nth(2).getByText('연도 추정', { exact: false })).toHaveCount(0);

  const unread = page.locator('details.unread-lines');
  await unread.getByText('읽지 않은 줄 2', { exact: true }).click();
  await expect(unread.getByRole('listitem')).toHaveText([
    `결제로 읽지 않음 ${pasted[3]}`,
    `결제로 읽지 않음 ${pasted[4]}`,
  ]);
});
