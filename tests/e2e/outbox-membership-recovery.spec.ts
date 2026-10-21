import { test, expect } from '@playwright/test';
import { expectLedgerViews, recordedRow } from './helpers/ledger-views';
import { registerWithRetry } from './helpers/registration';
import { e2eOrigin } from './helpers/e2e-servers';

test('pending payment cannot write after leaving a group and recovers once after a new invitation', async ({
  page,
  browser,
}, info) => {
  const origin = e2eOrigin(),
    password = 'test-password-123!';

  const family = await browser.newContext();

  try {
    const owner = await (
      await registerWithRetry(() =>
        family.request.post(`${origin}/api/auth/register`, {
          headers: { origin },
          data: {
            name: '공유 소유자',
            email: `queue-owner-${crypto.randomUUID()}@example.test`,
            password,
          },
        }),
      )
    ).json();

    const ownerMe = await (await family.request.get(`${origin}/api/me`)).json();
    const group = ownerMe.groups[0].id;

    const member = await (
      await registerWithRetry(() =>
        page.request.post('/api/auth/register', {
          headers: { origin },
          data: {
            name: '대기함 참여자',
            email: `queue-member-${crypto.randomUUID()}@example.test`,
            password,
          },
        }),
      )
    ).json();

    const join = async () => {
      const invite = await family.request.post(`${origin}/api/groups/${group}/invites`, {
        headers: { origin, 'x-csrf-token': owner.csrf },
      });
      expect(invite.status()).toBe(200);
      expect(
        (
          await page.request.post('/api/invites/join', {
            headers: { origin, 'x-csrf-token': member.csrf },
            data: { token: (await invite.json()).token },
          })
        ).status(),
      ).toBe(200);
    };

    await join();
    await page.goto('/');

    const choose = () =>
      page
        .getByRole('combobox', {
          name: info.project.name === 'mobile' ? '모바일 가계부 선택' : '가계부 선택',
          exact: true,
        })
        .filter({ visible: true })
        .first()
        .selectOption(group);
    const open = () =>
      page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

    await choose();
    await open();
    await page.getByRole('button', { name: '직접 기록', exact: true }).click();

    await page.getByLabel('어디에서', { exact: true }).fill('MEMBERSHIP RECOVERY CAFE');
    await page.getByLabel('카드·결제 수단', { exact: true }).fill('시험카드');
    await page.getByLabel('금액', { exact: true }).fill('9100');
    const bodies: string[] = [];

    page.on('request', request => {
      if (
        request.method() === 'POST' &&
        request.url().endsWith(`/api/groups/${group}/transactions`)
      )
        bodies.push(request.postData()!);
    });

    await page.route('**/api/groups/*/transactions', route =>
      route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.continue(),
    );
    await page.getByRole('button', { name: '기록 저장', exact: true }).click();
    const retry = () => page.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true });

    await expect(retry()).toBeVisible();
    await page.unroute('**/api/groups/*/transactions');

    // Another tab leaves while this tab still holds the previously authorized UI.
    expect(
      (
        await page.request.post(`/api/groups/${group}/leave`, {
          headers: { origin, 'x-csrf-token': member.csrf },
        })
      ).status(),
    ).toBe(200);
    const denied = page.waitForResponse(
      response =>
        response.request().method() === 'POST' &&
        response.url().endsWith(`/api/groups/${group}/transactions`),
    );

    // The API conceals groups outside the caller's membership with 404.
    await retry().click();
    expect((await denied).status()).toBe(404);

    await expect(retry()).toBeEnabled();
    const ledger = () => family.request.get(`${origin}/api/groups/${group}/transactions`);
    expect(await (await ledger()).json()).toHaveLength(0);
    await page.reload();
    const selected = page
      .getByRole('combobox', {
        name: info.project.name === 'mobile' ? '모바일 가계부 선택' : '가계부 선택',
        exact: true,
      })
      .filter({ visible: true })
      .first();
    await expect(selected.locator(`option[value="${group}"]`)).toHaveCount(0);

    await open();
    await expect(page.getByRole('region', { name: '보관된 등록 요청' })).toHaveCount(0);

    await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();

    await join();
    await page.reload();
    await choose();
    await open();

    await expect(page.getByRole('region', { name: '보관된 등록 요청' })).toContainText(
      'MEMBERSHIP RECOVERY CAFE',
    );

    await retry().click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await expect(page.locator('.big-money')).toHaveText('9,100원');

    await page.reload();
    await expect(page.locator('.big-money')).toHaveText('9,100원');
    const recovered = [
      recordedRow('대기함 참여자', {
        merchant: 'MEMBERSHIP RECOVERY CAFE',
        amountWon: 9100,
        category: '식비',
      }),
    ];
    await expectLedgerViews(page, { state: { rows: recovered }, viewer: '대기함 참여자' });
    const ownerPage = await family.newPage();
    await ownerPage.goto(`${origin}/`);
    await ownerPage.locator('.app').waitFor();
    await expectLedgerViews(ownerPage, { state: { rows: recovered }, viewer: '공유 소유자' });

    const rows = await (await ledger()).json();

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      ownerId: member.user.id,
      amount: 9100,
      merchant: 'MEMBERSHIP RECOVERY CAFE',
    });

    expect(bodies).toHaveLength(3);
    expect(new Set(bodies).size).toBe(1);

    await open();
    await expect(page.getByRole('region', { name: '보관된 등록 요청' })).toHaveCount(0);
  } finally {
    await family.close();
  }
});
