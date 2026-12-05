import { test, expect } from '@playwright/test';
import { expectLedgerViews, recordedRow } from './helpers/ledger-views';
import { submitRegistration } from './helpers/registration';
import { e2eOrigin } from './helpers/e2e-servers';

// Real registration/import/storage; only transport faults are injected.
for (const committed of [false, true])
  test(`queued payment survives startup outage and revoked session without leaking to another account (committed=${committed})`, async ({
    page,
  }, info) => {
    const email = `outbox-session-${crypto.randomUUID()}@example.test`,
      password = 'test-password-123!';

    const signup = async (address: string) => {
      await page.getByLabel('이름', { exact: true }).fill('복구 시험');
      await page.getByLabel('이메일', { exact: true }).fill(address);
      await page.getByLabel('비밀번호', { exact: true }).fill(password);

      await submitRegistration(page);
      await expect(page.locator('.big-money')).toHaveText('0원');
    };

    const open = () =>
      page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

    await page.goto('/');
    await signup(email);

    const me = await (await page.request.get('/api/me')).json();

    await open();
    await page.getByRole('button', { name: '직접 기록', exact: true }).click();

    await page.getByLabel('어디에서', { exact: true }).fill('PRIVATE RECOVERY CAFE');
    await page.getByLabel('카드·결제 수단', { exact: true }).fill('시험카드');
    await page.getByLabel('금액', { exact: true }).fill('8200');
    const requests: string[] = [];

    page.on('request', request => {
      if (
        request.method() === 'POST' &&
        request.url().endsWith(`/api/groups/${me.groups[0].id}/transactions`)
      )
        requests.push(request.postData()!);
    });

    await page.route('**/api/groups/*/transactions', async route => {
      if (route.request().method() !== 'POST') return route.continue();
      if (committed) expect((await route.fetch()).status()).toBe(200);
      await route.abort('internetdisconnected');
    });

    await page.getByRole('button', { name: '기록 저장', exact: true }).click();
    await expect(
      page.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }),
    ).toBeVisible();
    await page.unroute('**/api/groups/*/transactions');
    await page.route('**/api/me', route => route.abort('internetdisconnected'));
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('로그인 상태를 확인할 수 없어요');
    await expect(page.locator('body')).not.toContainText('PRIVATE RECOVERY CAFE');
    await page.getByRole('button', { name: '연결 다시 시도', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('로그인 상태를 확인할 수 없어요');
    // Revoke the actual session while its owner cannot reach the session endpoint.
    expect(
      (
        await page.request.post('/api/auth/logout', {
          headers: { origin: e2eOrigin(), 'x-csrf-token': me.csrf },
        })
      ).status(),
    ).toBe(200);
    await page.unroute('**/api/me');
    await page.getByRole('button', { name: '연결 다시 시도', exact: true }).click();
    // The revoked session leaves the queued payment on the device, and the sign-in screen says so.
    await expect(
      page.getByRole('status').filter({ hasText: '이 기기에 보관했어요' }),
    ).toBeVisible();
    await page.getByRole('button', { name: '처음인가요? 계정 만들기', exact: true }).click();
    await signup(`other-${crypto.randomUUID()}@example.test`);
    await open();
    await expect(page.getByRole('region', { name: '보관된 등록 요청' })).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('PRIVATE RECOVERY CAFE');
    await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
    // The other account's ledger carries nothing from the first account's queue.
    await expectLedgerViews(page, { state: { rows: [] }, viewer: '복구 시험' });
    await page
      .getByRole('button', {
        name: info.project.name === 'mobile' ? '설정 열기' : '설정',
        exact: true,
      })
      .click();
    await page.getByRole('button', { name: '이 계정에서 로그아웃', exact: true }).click();
    await page.getByRole('button', { name: '이미 계정이 있나요? 로그인', exact: true }).click();
    await page.getByLabel('이메일', { exact: true }).fill(email);
    await page.getByLabel('비밀번호', { exact: true }).fill(password);
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    await expect(page.locator('.big-money')).toHaveText(committed ? '8,200원' : '0원');
    await open();
    await expect(page.getByRole('region', { name: '보관된 등록 요청' })).toContainText(
      'PRIVATE RECOVERY CAFE',
    );
    await page.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.big-money')).toHaveText('8,200원');

    await page.reload();
    await expect(page.locator('.big-money')).toHaveText('8,200원');
    await expectLedgerViews(page, {
      state: {
        rows: [
          recordedRow('복구 시험', {
            merchant: 'PRIVATE RECOVERY CAFE',
            amountWon: 8200,
            category: '식비',
          }),
        ],
      },
      viewer: '복구 시험',
    });

    const rows = await (
      await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)
    ).json();

    expect(requests).toHaveLength(2);
    expect(requests[1]).toBe(requests[0]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      ownerId: me.user.id,
      amount: 8200,
      merchant: 'PRIVATE RECOVERY CAFE',
    });

    await open();
    await expect(page.getByRole('region', { name: '보관된 등록 요청' })).toHaveCount(0);
  });
