import { test, expect, type Page } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';

async function registerAccount(page: Page): Promise<string> {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('직접기록');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`manual-feedback-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);
  const me = await (await page.request.get('/api/me')).json();
  return me.groups[0].id;
}

test('a refused manual record marks each blank field by its name and description, and a saved one does not point at 분류 확인함', async ({
  page,
}) => {
  const groupId = await registerAccount(page);
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const merchant = dialog.getByLabel('어디에서');
  const issuer = dialog.getByLabel('카드·결제 수단');

  await merchant.fill('   ');
  await issuer.fill('  ');
  await dialog.getByLabel('금액', { exact: true }).fill('4800');
  await dialog.getByRole('button', { name: '기록 저장', exact: true }).click();

  await expect(merchant).toHaveAttribute('aria-invalid', 'true');
  await expect(merchant).toBeFocused();
  await expect(issuer).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByText('가맹점을 입력하세요.')).toBeVisible();
  await expect(dialog.getByText('결제 수단을 입력하세요.')).toBeVisible();
  await expect(dialog.getByText('입력을 확인하세요.')).toHaveCount(0);
  const namedMerchant = dialog.getByRole('textbox', { name: '어디에서', exact: true });
  const namedIssuer = dialog.getByRole('textbox', { name: '카드·결제 수단', exact: true });
  await expect(namedMerchant).toHaveAccessibleDescription('가맹점을 입력하세요.');
  await expect(namedIssuer).toHaveAccessibleDescription('결제 수단을 입력하세요.');
  const unsaved = await (await page.request.get(`/api/groups/${groupId}/transactions`)).json();
  expect(unsaved).toHaveLength(0);

  await merchant.fill('FEEDBACK CAFE');
  await expect(merchant).not.toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByText('가맹점을 입력하세요.')).toHaveCount(0);
  await expect(namedMerchant).toHaveAccessibleDescription('');
  await expect(issuer).toHaveAttribute('aria-invalid', 'true');

  await issuer.fill('삼성');
  await dialog.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole('status').filter({ hasText: '소비를 장부에 기록했어요.' }),
  ).toBeVisible();
  await expect(page.getByText('분류 확인함에서 확인하세요.')).toHaveCount(0);
  const saved = await (await page.request.get(`/api/groups/${groupId}/transactions`)).json();
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ merchant: 'FEEDBACK CAFE', issuer: '삼성' });
});
