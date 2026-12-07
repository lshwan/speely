import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { e2eOrigin } from './helpers/e2e-servers';
import { expectLedgerViews, recordedRow } from './helpers/ledger-views';

test('failed new ledger hides prior totals and allows switching back without mutation', async ({
  page,
}, info) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('가계부 연결 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`unavailable-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);
  await expect(page.locator('.big-money')).toHaveText('0원');
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill('기존 가계부 거래');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('시험카드');
  await page.getByLabel('금액', { exact: true }).fill('6500');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.locator('.big-money')).toHaveText('6,500원');
  const me = await (await page.request.get('/api/me')).json();
  const original = me.groups[0].id;
  const created = await page.request.post('/api/groups', {
    headers: { origin: e2eOrigin(), 'x-csrf-token': me.csrf },
    data: { name: '연결 시험용 별도 가계부' },
  });
  expect(created.status()).toBe(200);
  const other = (await created.json()).id;
  await page.reload();
  await expect(page.locator('.big-money')).toHaveText('6,500원');
  await page.route(`**/api/groups/${other}/transactions`, route =>
    route.abort('internetdisconnected'),
  );
  await page
    .getByRole('combobox', {
      name: info.project.name === 'mobile' ? '모바일 가계부 선택' : '가계부 선택',
      exact: true,
    })
    .selectOption(other);
  await expect(page.getByRole('alert')).toContainText('아직 소비 내역과 합계를 확인할 수 없습니다');
  await expect(page.locator('.ledger-unavailable')).toContainText(
    '서버에 연결하지 못했어요. 연결을 확인한 뒤 다시 시도하세요.',
  );
  await expect(page.locator('.big-money')).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: '가계부 선택', exact: true })).toHaveValue(other);
  await page.getByRole('combobox', { name: '가계부 선택', exact: true }).selectOption(original);
  await expect(page.locator('.big-money')).toHaveText('6,500원');
  const originalRows = [
    recordedRow('가계부 연결 시험', {
      merchant: '기존 가계부 거래',
      amountWon: 6500,
      category: '식비',
    }),
  ];
  await expectLedgerViews(page, { state: { rows: originalRows }, viewer: '가계부 연결 시험' });
  await page.unroute(`**/api/groups/${other}/transactions`);
  await page
    .getByRole('combobox', {
      name: info.project.name === 'mobile' ? '모바일 가계부 선택' : '가계부 선택',
      exact: true,
    })
    .selectOption(other);
  await expect(page.locator('.big-money')).toHaveText('0원');
  await page.reload();
  await expect(
    page.getByRole('combobox', {
      name: info.project.name === 'mobile' ? '모바일 가계부 선택' : '가계부 선택',
      exact: true,
    }),
  ).toHaveValue(other);
  await expect(page.locator('.big-money')).toHaveText('0원');
  await expectLedgerViews(page, { state: { rows: [] }, viewer: '가계부 연결 시험' });
  await page.evaluate(
    owner => sessionStorage.setItem(`speely-selected-group:${owner}`, crypto.randomUUID()),
    me.user.id,
  );
  await page.reload();
  await expect(
    page.getByRole('combobox', {
      name: info.project.name === 'mobile' ? '모바일 가계부 선택' : '가계부 선택',
      exact: true,
    }),
  ).toHaveValue(original);
  await expect(page.locator('.big-money')).toHaveText('6,500원');
  await expectLedgerViews(page, { state: { rows: originalRows }, viewer: '가계부 연결 시험' });
  const rows = await (await page.request.get(`/api/groups/${original}/transactions`)).json();

  expect(rows).toHaveLength(1);
  expect(rows[0].amount).toBe(6500);
});

test('a ledger that fails to load shows its own error reference over an older unrelated error', async ({
  page,
}, info) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('가계부 오류 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`unavailable-stale-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);
  await expect(page.locator('.big-money')).toHaveText('0원');
  const me = await (await page.request.get('/api/me')).json();
  const created = await page.request.post('/api/groups', {
    headers: { origin: e2eOrigin(), 'x-csrf-token': me.csrf },
    data: { name: '오류 시험용 별도 가계부' },
  });
  expect(created.status()).toBe(200);
  const other = (await created.json()).id;
  await page.reload();
  await expect(page.locator('.big-money')).toHaveText('0원');

  const sharingMembers = '**/api/groups/*/members';
  await page.route(sharingMembers, route => route.abort('internetdisconnected'));
  await page.getByRole('button', { name: '함께 쓰기', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('서버에 연결하지 못했어요');
  await page.unroute(sharingMembers);

  await page.route(`**/api/groups/${other}/transactions`, route =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      headers: { 'x-trace-id': '0af7651916cd43dd8448eb211c80319c' },
      body: JSON.stringify({ error: '요청을 처리하지 못했습니다.' }),
    }),
  );
  await page
    .getByRole('combobox', {
      name: info.project.name === 'mobile' ? '모바일 가계부 선택' : '가계부 선택',
      exact: true,
    })
    .selectOption(other);

  const unavailable = page.locator('.ledger-unavailable');
  await expect(unavailable).toContainText('요청을 처리하지 못했습니다. (오류 번호 0af76519)');
  await expect(unavailable).not.toContainText('서버에 연결하지 못했어요');

  await page.route('**/api/auth/logout', route => route.abort('internetdisconnected'));
  await unavailable.getByRole('button', { name: '로그아웃', exact: true }).click();
  await expect(unavailable).toContainText('서버에 연결하지 못했어요');
  await expect(unavailable).not.toContainText('오류 번호 0af76519');

  await unavailable.getByRole('button', { name: '소비 내역 다시 불러오기', exact: true }).click();
  await expect(unavailable).toContainText('오류 번호 0af76519');
  const originalLoaded = page.waitForResponse(
    response =>
      response.url().endsWith(`/api/groups/${me.groups[0].id}/transactions`) && response.ok(),
  );
  await unavailable
    .getByRole('combobox', { name: '가계부 선택', exact: true })
    .selectOption(me.groups[0].id);
  await originalLoaded;
  await expect(unavailable).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
