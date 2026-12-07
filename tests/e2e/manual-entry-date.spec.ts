import { test, expect, type Page } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';

const beforeMidnight = new Date('2026-11-30T23:59:00+09:00');
const afterMidnight = new Date('2026-12-01T00:00:05+09:00');
const afterNextMidnight = new Date('2026-12-02T00:00:05+09:00');

async function openManualEntry(page: Page): Promise<void> {
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
}

test('an untouched manual date keeps the day the entry started across midnight', async ({
  page,
}) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('자정시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`midnight-${crypto.randomUUID()}@example.test`);

  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);
  const me = await (await page.request.get('/api/me')).json();
  const dateField = page.getByLabel('날짜', { exact: true });

  await page.clock.setFixedTime(beforeMidnight);
  await openManualEntry(page);
  await expect(dateField).toHaveValue('2026-11-30');

  await page.clock.setFixedTime(afterMidnight);
  await page.getByRole('button', { name: '붙여넣기 · 파일', exact: true }).click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await expect(dateField).toHaveValue('2026-11-30');

  await page.getByLabel('어디에서', { exact: true }).fill('MIDNIGHT CAFE');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill('4800');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const rows = await (await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ merchant: 'MIDNIGHT CAFE', date: '2026-11-30' });

  await openManualEntry(page);
  await expect(dateField).toHaveValue('2026-12-01');

  await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
  await page.clock.setFixedTime(afterNextMidnight);
  await openManualEntry(page);
  await expect(dateField).toHaveValue('2026-12-02');
});
