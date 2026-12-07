import { test, expect, type Page } from '@playwright/test';
import { openLedger, registerSyntheticAccount, reloadLedger } from './helpers/ledger-accounts';

async function openSharing(page: Page): Promise<void> {
  const account = await registerSyntheticAccount(page.request, '초대한 사람');
  await openLedger(page, account.personalGroupId);
  await page.getByRole('button', { name: '함께 쓰기', exact: true }).click();
}

async function createInviteCode(page: Page): Promise<string> {
  await page.getByRole('button', { name: '초대 코드 만들기', exact: true }).click();
  return page.getByLabel('초대 코드', { exact: true }).and(page.locator('[readonly]')).inputValue();
}

test('a pending invite stays listed with its expiry and cancel after reopening, without its code', async ({
  page,
}) => {
  await openSharing(page);
  const token = await createInviteCode(page);
  const pendingInvites = page.getByRole('list', { name: '대기 중인 초대 코드' });

  await reloadLedger(page);
  await page.getByRole('button', { name: '함께 쓰기', exact: true }).click();

  await expect(pendingInvites.getByRole('listitem')).toHaveCount(1);
  await expect(pendingInvites).toContainText(/\d+\. \d+\. \d{2}:\d{2}까지/);
  await expect(pendingInvites.getByLabel('숨긴 초대 코드')).toBeVisible();
  await expect(page.locator('main')).not.toContainText(token);
  await expect(page.locator(`input[value="${token}"]`)).toHaveCount(0);

  await pendingInvites.getByRole('button', { name: '초대 코드 취소', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('초대 코드를 취소');
  await expect(pendingInvites).toHaveCount(0);

  await reloadLedger(page);
  await page.getByRole('button', { name: '함께 쓰기', exact: true }).click();
  await expect(page.getByRole('button', { name: '초대 코드 만들기', exact: true })).toBeVisible();
  await expect(pendingInvites).toHaveCount(0);
});

test('joining with your own code says so beside the join button on every attempt', async ({
  page,
}) => {
  await openSharing(page);
  const token = await createInviteCode(page);
  await page.getByRole('button', { name: '초대 코드로 참여', exact: true }).click();
  const joinForm = page
    .locator('form')
    .filter({ has: page.getByRole('button', { name: '함께 쓰기 시작' }) });
  const refusal = joinForm.getByRole('alert');

  const heldJoins: Array<() => void> = [];
  await page.route('**/api/invites/join', async route => {
    await new Promise<void>(resolve => heldJoins.push(resolve));
    await route.continue();
  });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const sent = page.waitForRequest(request => request.url().endsWith('/api/invites/join'));
    const answered = page.waitForResponse(response => response.url().endsWith('/api/invites/join'));
    await joinForm.getByLabel('초대 코드', { exact: true }).fill(token);
    await joinForm.getByRole('button', { name: '함께 쓰기 시작', exact: true }).click();
    await sent;
    await expect(refusal).toHaveCount(0);
    await expect.poll(() => heldJoins.length).toBe(attempt + 1);
    heldJoins[attempt]();
    expect((await answered).status()).toBe(409);
    await expect(refusal).toHaveText('내가 만든 초대 코드예요.');
    await expect(refusal).toBeInViewport();
  }

  await expect(
    page.getByRole('list', { name: '대기 중인 초대 코드' }).getByRole('listitem'),
  ).toHaveCount(1);
});

test('an invite list read before a new invite arrives late without dropping the new code', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '초대한 사람');
  let releaseList = () => {};
  const listHeld = new Promise<void>(resolve => (releaseList = resolve));
  let markListRead = () => {};
  const listRead = new Promise<void>(resolve => (markListRead = resolve));
  await page.route(`**/api/groups/${account.personalGroupId}/invites`, async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const readBeforeCreate = await route.fetch();
    markListRead();
    await listHeld;
    await route.fulfill({ response: readBeforeCreate });
  });
  await openLedger(page, account.personalGroupId);
  await page.getByRole('button', { name: '함께 쓰기', exact: true }).click();
  const listAnswered = page.waitForResponse(
    response => response.url().endsWith('/invites') && response.request().method() === 'GET',
  );

  await listRead;
  const token = await createInviteCode(page);
  releaseList();
  await listAnswered;

  const pendingInvites = page.getByRole('list', { name: '대기 중인 초대 코드' });
  await expect(pendingInvites.getByRole('listitem')).toHaveCount(1);
  await expect(
    page.getByLabel('초대 코드', { exact: true }).and(page.locator('[readonly]')),
  ).toHaveValue(token);
});

test('a sharing list that failed to load keeps its error after a background ledger refresh succeeds', async ({
  page,
}) => {
  const sharingReads = /\/api\/groups\/[^/]+\/(members|invites)$/;
  await page.clock.install();
  const account = await registerSyntheticAccount(page.request, '초대한 사람');
  await openLedger(page, account.personalGroupId);
  await page.route(sharingReads, route => route.abort('internetdisconnected'));
  await page.getByRole('button', { name: '함께 쓰기', exact: true }).click();
  const failure = page
    .getByRole('alert')
    .filter({ hasText: '서버에 연결하지 못했어요. 연결을 확인한 뒤 다시 시도하세요.' });
  await expect(failure).toBeVisible();

  await page.unroute(sharingReads);
  const ledgerRead = page.waitForResponse(
    response =>
      response.request().method() === 'GET' &&
      /\/api\/groups\/[^/]+\/transactions$/.test(response.url()) &&
      response.ok(),
  );
  await page.clock.fastForward(30_000);
  await ledgerRead;

  await expect(failure).toBeVisible();
});

test('invite actions wait while another action of the app is running', async ({
  page,
  isMobile,
}) => {
  const account = await registerSyntheticAccount(page.request, '초대한 사람');
  await openLedger(page, account.personalGroupId);
  await page.getByRole('button', { name: isMobile ? '설정 열기' : '설정', exact: true }).click();
  await page.getByRole('button', { name: '소비 패턴 개선 참여', exact: true }).click();

  const heldConsent: Array<() => void> = [];
  await page.route('**/api/consent', async route => {
    await new Promise<void>(resolve => heldConsent.push(resolve));
    await route.continue();
  });
  const consentSent = page.waitForRequest(request => request.url().endsWith('/api/consent'));
  await page.getByRole('checkbox', { name: '선택적으로 참여하기' }).click();
  await consentSent;

  await page.getByRole('button', { name: '함께 쓰기', exact: true }).click();
  const createInvite = page.getByRole('button', { name: '초대 코드 만들기', exact: true });
  await expect(createInvite).toBeDisabled();
  await page.getByRole('button', { name: '초대 코드로 참여', exact: true }).click();
  await expect(page.getByRole('button', { name: '함께 쓰기 시작' })).toBeDisabled();

  for (const release of heldConsent) release();
  await expect(createInvite).toBeEnabled();
});
