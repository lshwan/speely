import { test, expect, type APIRequestContext } from '@playwright/test';
import { registerWithRetry } from './helpers/registration';
import { seoulDate } from '../../domain/ledger';
import { e2eOrigin } from './helpers/e2e-servers';
import { expectLedgerViews, importedRow, refundRow } from './helpers/ledger-views';

const origin = e2eOrigin();

// Reserve room for the two-account flow without disabling production limits.
test.beforeEach(async ({ request }, info) => {
  const response = await request.get('/api/health');
  const remaining = Number(response.headers()['x-ratelimit-remaining']);

  if (Number.isFinite(remaining) && remaining < 90) {
    const seconds = Number(response.headers()['x-ratelimit-reset']);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60)
      throw new Error('Unexpected rate-limit reset header');
    info.setTimeout(info.timeout + (seconds + 1) * 1000);
    await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
  }
});

test('family sees confirmed purchase and linked refund without gaining edit authority', async ({
  page,
  browser,
}) => {
  const register = async (request: APIRequestContext, name: string) => {
    const response = await registerWithRetry(() =>
      request.post(`${origin}/api/auth/register`, {
        headers: { origin },
        data: {
          name,
          email: `shared-review-${crypto.randomUUID()}@example.test`,
          password: 'test-password-123!',
        },
      }),
    );

    expect(response.status()).toBe(200);
    return response.json();
  };

  const authorAccount = await register(page.request, '작성자');

  const me = await (await page.request.get('/api/me')).json(),
    group = me.groups[0].id;

  const headers = { origin, 'x-csrf-token': authorAccount.csrf };
  const context = await browser.newContext({ baseURL: origin, viewport: page.viewportSize()! });

  try {
    const familyAccount = await register(context.request, '함께 보는 가족');
    const invite = await (
      await page.request.post(`/api/groups/${group}/invites`, { headers })
    ).json();
    expect(
      (
        await context.request.post('/api/invites/join', {
          headers: { origin, 'x-csrf-token': familyAccount.csrf },
          data: { token: invite.token },
        })
      ).status(),
    ).toBe(200);

    const base = {
      issuer: '시험카드',
      amount: 9000,
      currency: 'KRW',
      date: seoulDate(new Date()),
      time: '12:00',
      kind: 'purchase',
      installments: 1,
      category: '기타',
      classification: 'suggested',
      source: 'paste',
      sourceKey: null,
      refundOf: null,
      payerId: null,
      consumerId: null,
      groupCategoryId: null,
    };

    const create = async (value: object) =>
      expect(
        (
          await page.request.post(`/api/groups/${group}/transactions`, {
            headers,
            data: { transactions: [{ ...base, clientId: crypto.randomUUID(), ...value }] },
          })
        ).status(),
      ).toBe(200);
    await create({ merchant: '공유식당' });
    const original = (
      await (await page.request.get(`/api/groups/${group}/transactions`)).json()
    )[0];
    await create({ merchant: '부분환불', kind: 'refund', amount: 2000, refundOf: original.id });

    const family = await context.newPage();
    await family.goto('/');

    await family
      .getByRole('combobox', { name: /^(모바일 )?가계부 선택$/ })
      .filter({ visible: true })
      .selectOption(group);
    await expect(family.locator('.big-money')).toContainText('7,000');

    await family.getByRole('button', { name: /^분류 확인(?: \d+)?$/ }).click();
    await expect(
      family.getByRole('heading', { name: '모두 확인했어요', exact: true }),
    ).toBeVisible();

    // The writer's suggestions count in the family's totals while the family's own inbox stays empty.
    const suggestedPurchase = importedRow('작성자', { merchant: '공유식당', amountWon: 9000 });
    await expectLedgerViews(family, {
      state: {
        rows: [
          suggestedPurchase,
          {
            ...refundRow(suggestedPurchase, { amountWon: 2000 }),
            merchant: '부분환불',
            status: 'suggested',
          },
        ],
      },
      viewer: '함께 보는 가족',
    });

    const denied = await context.request.patch(`/api/groups/${group}/transactions/${original.id}`, {
      headers: { origin, 'x-csrf-token': familyAccount.csrf },
      data: {
        revision: original.revision,
        category: '쇼핑',
        payerId: null,
        consumerId: null,
        groupCategoryId: null,
      },
    });

    expect(denied.status()).toBe(404);

    await page.goto('/');
    await page.getByRole('button', { name: /^분류 확인(?: \d+)?$/ }).click();

    await page.getByRole('combobox', { name: '공유식당 분류', exact: true }).selectOption('식비');
    await page.getByLabel('공유식당 사람 정보 수정', { exact: true }).click();
    await page
      .getByRole('combobox', { name: '공유식당 실제 소비자', exact: true })
      .selectOption(familyAccount.user.id);
    await page.getByRole('button', { name: '제안대로 모두 확인', exact: true }).click();
    await expect(page.getByRole('heading', { name: '모두 확인했어요', exact: true })).toBeVisible();

    await family.reload();
    await family.getByRole('button', { name: '소비 내역', exact: true }).click();

    await expect(family.locator('.transaction')).toHaveCount(2);
    await expect(family.locator('.category-tag')).toHaveText(['식비', '식비']);

    for (const row of await family.locator('.transaction').all())
      await expect(row.locator('small')).toContainText('소비: 함께 보는 가족');

    await expect(family.getByText('사람 정보 수정', { exact: true })).toHaveCount(0);

    await family.getByRole('button', { name: '나의 다이어리', exact: true }).click();
    await expect(family.locator('.big-money')).toContainText('7,000');

    const confirmedPurchase = {
      ...importedRow('작성자', { merchant: '공유식당', amountWon: 9000, category: '식비' }),
      status: 'confirmed' as const,
      spender: '함께 보는 가족',
    };
    const familyRows = [
      confirmedPurchase,
      { ...refundRow(confirmedPurchase, { amountWon: 2000 }), merchant: '부분환불' },
    ];
    await expectLedgerViews(family, { state: { rows: familyRows }, viewer: '함께 보는 가족' });
    await expectLedgerViews(page, { state: { rows: familyRows }, viewer: '작성자' });

    const stored = await (await context.request.get(`/api/groups/${group}/transactions`)).json();
    expect(stored).toHaveLength(2);

    for (const row of stored)
      expect(row).toMatchObject({
        category: '식비',
        classification: 'confirmed',
        consumerId: familyAccount.user.id,
        ownerId: authorAccount.user.id,
      });

    expect(
      stored.reduce(
        (sum: number, row: { kind: string; amount: number }) =>
          sum + (row.kind === 'refund' ? -row.amount : row.amount),
        0,
      ),
    ).toBe(7000);
  } finally {
    await context.close();
  }
});
