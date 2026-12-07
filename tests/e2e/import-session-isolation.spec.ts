import { suggestEveryCategoryAsOther } from './helpers/category-suggestions';
import { submitRegistration, showSignUp } from './helpers/registration';
import { test, expect } from '@playwright/test';
import { e2eOrigin } from './helpers/e2e-servers';
import { routeJevExtraction } from './helpers/jev-extraction';
import { openBulkTools } from './helpers/import-steps';

test('draft source survives reopening but is discarded across group and account changes', async ({
  page,
}, info) => {
  // Deterministic extraction double: tests UI state isolation, not model quality.
  const extracted = {
    issuer: '합성카드',
    merchant: '합성가게',
    amount: 1000,
    currency: 'KRW',
    date: '2026-08-01',
    time: null,
    kind: 'purchase',
    installments: 1,
    category: '기타',
    evidence: { issuer: null, merchant: null, amount: null, date: null, time: null, kind: null },
    issues: [],
  };

  await routeJevExtraction(page, () => ({ status: 200, transactions: [extracted] }));
  await suggestEveryCategoryAsOther(page);

  const read = async () => {
    await page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();
    await expect(page.locator('.draft')).toHaveCount(1);
  };

  const bulk = () => page.getByLabel('적용할 카드사', { exact: true });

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
  const discardReview = () =>
    page.getByRole('button', { name: '보관하지 않고 닫기', exact: true }).click();
  const close = async () => {
    await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
    await discardReview();
  };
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
  await read();
  await openBulkTools(page);
  await bulk().fill('첫 가계부 카드');
  await close();

  await expect(page.getByRole('dialog')).toHaveCount(0);

  await open();
  await expect(bulk()).toHaveValue('첫 가계부 카드');
  await page.getByRole('button', { name: '이전', exact: true }).click();
  await expect(raw()).toHaveValue('PRIVATE FIRST GROUP SOURCE');

  await page.keyboard.press('Escape');
  await discardReview();

  await groups().selectOption(other);
  await open();
  await expect(raw()).toHaveValue('');
  await raw().fill('SECOND GROUP SOURCE');
  await read();
  await expect(bulk()).toHaveValue('');
  await close();

  await groups().selectOption(me.groups[0].id);
  await open();
  await expect(raw()).toHaveValue('');

  await raw().fill('PRIVATE ACCOUNT SOURCE');
  await read();
  await expect(bulk()).toHaveValue('');
  await openBulkTools(page);
  await bulk().fill('첫 계정 카드');
  await close();

  await page
    .getByRole('button', {
      name: info.project.name === 'mobile' ? '설정 열기' : '설정',
      exact: true,
    })
    .click();
  await page.getByRole('button', { name: '이 계정에서 로그아웃', exact: true }).click();
  await expect(page.getByRole('heading', { name: '다시 만나 반가워요' })).toBeVisible();
  expect(await page.locator('body').textContent()).not.toContain('PRIVATE ACCOUNT SOURCE');

  await signup();
  await open();
  await expect(raw()).toHaveValue('');
  await raw().fill('NEW ACCOUNT SOURCE');
  await read();
  await expect(bulk()).toHaveValue('');
});
