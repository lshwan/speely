import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';

test('saved import remains available and replacing unsaved input requires confirmation', async ({
  page,
}) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('초안 전환 시험');

  await page
    .getByLabel('이메일', { exact: true })
    .fill(`draft-switch-${crypto.randomUUID()}@example.test`);

  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  const me = await (await page.request.get('/api/me')).json(),
    scope = { owner: me.user.id, group: me.groups[0].id };

  const load = () =>
    page.evaluate(
      async ({ owner, group }) =>
        (await import('/app/offline/import-drafts.ts' as string)).loadImportDraft(owner, group),
      scope,
    );
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  const input = page.getByRole('textbox', { name: '카드 사용 원문', exact: true });
  const saved = '가맹점,이용금액,거래일자\n시험식당,9000,2026-09-01';

  await input.fill(saved);
  await page.getByRole('button', { name: '원문과 확인 내역 보관', exact: true }).click();

  await expect(page.getByRole('status')).toContainText('암호화해 보관했어요');
  const original = await load();
  await input.fill('보관하지 않은 두 번째 명세서');
  await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  const restore = page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true });

  page.once('dialog', async dialog => {
    expect(dialog.type()).toBe('confirm');
    expect(dialog.message()).toContain('수정 내용과 표의 행 선택은 사라집니다');
    await dialog.dismiss();
  });

  await restore.click();
  await expect(input).toHaveValue('보관하지 않은 두 번째 명세서');

  expect(await load()).toEqual(original);

  page.once('dialog', dialog => dialog.accept());
  await restore.click();
  await expect(input).toHaveValue(saved);

  await expect(restore).toBeVisible();
  expect(await load()).toEqual(original);

  // Returning a second time must also work without restarting the app.
  await input.fill('세 번째 명세서');
  page.once('dialog', dialog => dialog.accept());
  await restore.click();
  await expect(input).toHaveValue(saved);

  expect(await load()).toEqual(original);
  expect(await (await page.request.get(`/api/groups/${scope.group}/transactions`)).json()).toEqual(
    [],
  );
});
