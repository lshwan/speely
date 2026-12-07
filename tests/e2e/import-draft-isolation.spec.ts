import { submitRegistration, showSignUp } from './helpers/registration';
import { test, expect } from '@playwright/test';
import { e2eOrigin } from './helpers/e2e-servers';

test('saved import draft stays private across groups and another member of the same shared group', async ({
  page,
}, info) => {
  const signup = async () => {
    await showSignUp(page);
    await page.getByLabel('이름', { exact: true }).fill('초안격리시험');
    await page
      .getByLabel('이메일', { exact: true })
      .fill(`draft-scope-${crypto.randomUUID()}@example.test`);
    await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
    await submitRegistration(page);
    await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
  };

  const open = () =>
    page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  const close = () => page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
  const raw = () => page.getByLabel('카드 사용 원문', { exact: true });

  await page.goto('/');
  await signup();

  const me = await (await page.request.get('/api/me')).json();
  const created = await page.request.post('/api/groups', {
    headers: { origin: e2eOrigin(), 'x-csrf-token': me.csrf },
    data: { name: '다른 원장' },
  });

  expect(created.status()).toBe(200);
  const other = (await created.json()).id;

  await page.reload();
  const groups = () =>
    page
      .getByRole('combobox', {
        name: info.project.name === 'mobile' ? '모바일 가계부 선택' : '가계부 선택',
        exact: true,
      })
      .filter({ visible: true })
      .first();
  await groups().selectOption(me.groups[0].id);

  await open();
  await raw().fill('PRIVATE FIRST GROUP SOURCE');

  await page.getByRole('button', { name: '원문과 확인 내역 보관', exact: true }).click();

  await expect(page.getByRole('status')).toContainText('암호화해 보관했어요');
  await close();

  await expect(page.getByRole('dialog')).toHaveCount(0);

  await open();
  await expect(raw()).toHaveValue('PRIVATE FIRST GROUP SOURCE');

  await page.keyboard.press('Escape');

  await groups().selectOption(other);
  await open();
  await expect(raw()).toHaveValue('');
  await expect(
    page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }),
  ).toHaveCount(0);
  await close();

  await groups().selectOption(me.groups[0].id);
  await open();
  await expect(raw()).toHaveValue('');

  await page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }).click();

  await expect(raw()).toHaveValue('PRIVATE FIRST GROUP SOURCE');
  await close();

  const invite = await page.request.post(`/api/groups/${me.groups[0].id}/invites`, {
    headers: { origin: e2eOrigin(), 'x-csrf-token': me.csrf },
  });

  expect(invite.status()).toBe(200);
  const token = (await invite.json()).token;

  await page
    .getByRole('button', {
      name: info.project.name === 'mobile' ? '설정 열기' : '설정',
      exact: true,
    })
    .click();
  await page.getByRole('button', { name: '이 계정에서 로그아웃', exact: true }).click();
  await expect(page.getByRole('heading', { name: '다시 만나 반가워요' })).toBeVisible();
  expect(await page.locator('body').textContent()).not.toContain('PRIVATE FIRST GROUP SOURCE');
  await signup();
  const second = await (await page.request.get('/api/me')).json();

  const joined = await page.request.post('/api/invites/join', {
    headers: { origin: e2eOrigin(), 'x-csrf-token': second.csrf },
    data: { token },
  });
  expect(joined.status()).toBe(200);

  await page.reload();
  await groups().selectOption(me.groups[0].id);
  await open();
  await expect(raw()).toHaveValue('');

  await expect(
    page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }),
  ).toHaveCount(0);
  expect(await page.locator('body').textContent()).not.toContain('PRIVATE FIRST GROUP SOURCE');
  const retained = await page.evaluate(
    async ({ owner, group }) =>
      (
        await (
          await import('/app/offline/import-drafts.ts' as string)
        ).loadImportDraft(owner, group)
      ).payload.raw,
    { owner: me.user.id, group: me.groups[0].id },
  );
  // Test-only direct store inspection: same-origin script access is outside the app account-isolation guarantee.
  expect(retained).toBe('PRIVATE FIRST GROUP SOURCE');
});
