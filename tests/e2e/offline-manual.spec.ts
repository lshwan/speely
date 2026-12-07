import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { expectLedgerViews, recordedRow } from './helpers/ledger-views';

test('offline manual input is encrypted, survives reconnect reload and commits once', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('오프라인시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`offline-${crypto.randomUUID()}@example.test`);

  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  const me = await (await page.request.get('/api/me')).json();
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await context.setOffline(true);
  await page.getByLabel('어디에서', { exact: true }).fill('OFFLINE PRIVATE CAFE');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill('7300');
  await page.getByRole('button', { name: '작성 중인 기록 보관', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('초안을 보관했어요');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('인터넷에 연결되어 있지 않아요');
  await expect(
    page.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }),
  ).toBeVisible();
  // Retry while still offline must keep the same transaction request, not invent a new payment.
  await page.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('인터넷에 연결되어 있지 않아요');
  await context.setOffline(false);
  expect(
    await (await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json(),
  ).toHaveLength(0);
  await page.reload();
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await expect(page.getByRole('region', { name: '보관된 등록 요청' })).toContainText(
    'OFFLINE PRIVATE CAFE',
  );
  await page.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.big-money')).toContainText('7,300');
  const rows = await (await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json();

  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ merchant: 'OFFLINE PRIVATE CAFE', amount: 7300 });
  // The resent record appears exactly once in every view, before and after a reload.
  const resent = [
    recordedRow('오프라인시험', {
      merchant: 'OFFLINE PRIVATE CAFE',
      amountWon: 7300,
      category: '식비',
    }),
  ];
  await expectLedgerViews(page, { state: { rows: resent }, viewer: '오프라인시험' });

  await page.reload();
  await expect(page.locator('.big-money')).toContainText('7,300');
  await expectLedgerViews(page, { state: { rows: resent }, viewer: '오프라인시험' });

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await expect(
    page.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await expect(
    page.getByRole('button', { name: '보관한 초안 이어 쓰기', exact: true }),
  ).toHaveCount(0);
});
