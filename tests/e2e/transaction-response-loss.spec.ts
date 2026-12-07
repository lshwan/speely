import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { seoulDate } from '../../domain/ledger';
import { expectLedgerViews, importedRow } from './helpers/ledger-views';

// Keep the server's request limits enabled during combined suites.
test.beforeEach(async ({ request }, info) => {
  const response = await request.get('/api/health'),
    remaining = Number(response.headers()['x-ratelimit-remaining']);

  if (Number.isFinite(remaining) && remaining < 60) {
    const seconds = Number(response.headers()['x-ratelimit-reset']);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60)
      throw Error('Invalid rate window');
    info.setTimeout(info.timeout + (seconds + 1) * 1000);
    await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
  }
});

for (const mode of ['confirm', 'people'] as const)
  test(`lost ${mode} response preserves values and respects a later remote update`, async ({
    page,
  }) => {
    await page.goto('/');
    await showSignUp(page);
    await page.getByLabel('이름', { exact: true }).fill('수정응답시험');

    await page
      .getByLabel('이메일', { exact: true })
      .fill(`mutation-loss-${crypto.randomUUID()}@example.test`);
    await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
    await submitRegistration(page);

    const me = await (await page.request.get('/api/me')).json(),
      group = me.groups[0].id;

    const headers = { origin: 'http://127.0.0.1:4173', 'x-csrf-token': me.csrf };
    const path = `/api/groups/${group}/transactions`;

    const fixture = {
      clientId: crypto.randomUUID(),
      issuer: '삼성',
      merchant: '응답유실카페',
      amount: 7000,
      currency: 'KRW',
      date: seoulDate(new Date()),
      time: null,
      kind: 'purchase',
      installments: 1,
      category: '카페',
      classification: 'suggested',
      source: 'paste',
      sourceKey: null,
      refundOf: null,
      payerId: null,
      consumerId: null,
      groupCategoryId: null,
    };

    expect(
      (await page.request.post(path, { headers, data: { transactions: [fixture] } })).status(),
    ).toBe(200);

    const read = async () => await (await page.request.get(path)).json();
    const original = (await read())[0];

    await page.reload();
    await page
      .getByRole('button', {
        name: mode === 'confirm' ? /^분류 확인(?: \d+)?$/ : '소비 내역',
        exact: mode === 'people',
      })
      .click();

    if (mode === 'people')
      await page.getByLabel('응답유실카페 사람 정보 수정', { exact: true }).click();
    const field = page.getByRole('combobox', {
      name: mode === 'confirm' ? '응답유실카페 분류' : '응답유실카페 실제 소비자',
      exact: true,
    });

    const selected = mode === 'confirm' ? '식비' : me.user.id;
    await field.selectOption(selected);

    let committed!: () => void;
    let release!: () => void;

    const committedPromise = new Promise<void>(resolve => (committed = resolve)),
      releasePromise = new Promise<void>(resolve => (release = resolve));

    let dropped = false;
    const droppedWrite = `**${path}/${original.id}${mode === 'people' ? '/people' : ''}`;

    await page.route(droppedWrite, async route => {
      if (dropped || route.request().method() !== (mode === 'people' ? 'PUT' : 'PATCH'))
        return route.continue();

      dropped = true;
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      committed();
      await releasePromise;
      await route.abort('failed');
    });

    const save = page.getByRole('button', {
      name: mode === 'confirm' ? '응답유실카페 확인' : '사람 정보 저장',
      exact: true,
    });

    await save.click();
    await committedPromise;

    try {
      await expect(field).toBeDisabled();
      await expect(save).toBeDisabled();
    } finally {
      release();
    }

    await expect(field).toBeEnabled();
    // An active route disables the HTTP cache and holds every request for the matcher.
    await page.unroute(droppedWrite);
    await expect(field).toHaveValue(selected);
    await expect(page.getByRole('alert')).toContainText('연결');

    expect((await read())[0].revision).toBe(2);
    // Another device commits after the uncertain response. Retrying must not overwrite it.
    expect(
      (
        await page.request.patch(`${path}/${original.id}`, {
          headers,
          data: {
            revision: 2,
            category: '쇼핑',
            payerId: me.user.id,
            consumerId: null,
            groupCategoryId: null,
          },
        })
      ).status(),
    ).toBe(200);

    await save.click();
    const conflict = page.getByRole('region', { name: '소비 내역 수정 충돌' });
    await expect(conflict).toBeVisible();
    await expect(conflict).toContainText('쇼핑');

    await conflict.getByRole('button', { name: '최신 내역 사용', exact: true }).click();
    await expect(conflict).toHaveCount(0);

    const rows = await read();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      revision: 3,
      category: '쇼핑',
      payerId: me.user.id,
      consumerId: null,
      amount: 7000,
    });

    await page.reload();
    await expect(page.locator('.big-money')).toContainText('7,000');
    // The other device's 쇼핑 confirmation is what every view shows, counted once.
    await expectLedgerViews(page, {
      state: {
        rows: [
          {
            ...importedRow('수정응답시험', {
              merchant: '응답유실카페',
              amountWon: 7000,
              category: '쇼핑',
            }),
            status: 'confirmed',
            cardHolder: '수정응답시험',
          },
        ],
      },
      viewer: '수정응답시험',
    });
  });
