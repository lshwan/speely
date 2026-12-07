import { submitRegistration, showSignUp } from './helpers/registration';
import { showMoreFields } from './helpers/ledger-actions';
import { test, expect } from '@playwright/test';

test('same-session close and reopen preserves manual fields then successful save clears them', async ({
  page,
}) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('입력보존시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`manual-preserve-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill('작성중카페');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('우리카드');
  await page.getByLabel('금액', { exact: true }).fill('8300');
  await page.getByLabel('날짜', { exact: true }).fill('2026-08-23');
  await showMoreFields(page);
  await page.getByLabel('시간', { exact: true }).fill('13:42');
  await page.getByLabel('할부 개월 (일시불은 1)', { exact: true }).fill('3');
  await page.getByRole('button', { name: '붙여넣기 · 파일', exact: true }).click();
  await page.getByLabel('카드 사용 원문', { exact: true }).fill('아직 읽지 않은 별도 원문');
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await expect(page.getByLabel('어디에서', { exact: true })).toHaveValue('작성중카페');
  await expect(page.getByLabel('카드·결제 수단', { exact: true })).toHaveValue('우리카드');
  await expect(page.getByLabel('금액', { exact: true })).toHaveValue('8,300');
  await expect(page.getByLabel('날짜', { exact: true })).toHaveValue('2026-08-23');
  await expect(page.getByLabel('시간', { exact: true })).toHaveValue('13:42');
  await expect(page.getByLabel('할부 개월 (일시불은 1)', { exact: true })).toHaveValue('3');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const me = await (await page.request.get('/api/me')).json();
  const rows = await (await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    merchant: '작성중카페',
    issuer: '우리카드',
    amount: 8300,
    date: '2026-08-23',
    time: '13:42',
    installments: 3,
  });
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await expect(page.getByLabel('카드 사용 원문', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await expect(page.getByLabel('어디에서', { exact: true })).toHaveValue('');
});
