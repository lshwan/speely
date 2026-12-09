import { test, expect, type Locator } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { seoulDate } from '../../domain/ledger';
import { expectLedgerViews, importedRow, type LedgerRow } from './helpers/ledger-views';

/** A phone whose people sheet sits fixed over the lower screen. */
const phoneViewport = { width: 390, height: 844 };

/** Whether a tap at the control's centre, without scrolling, lands on it. */
async function takesTapInPlace(control: Locator): Promise<boolean> {
  return await control.evaluate(element => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return hit !== null && element.contains(hit);
  });
}

// UI suites share one loopback address. Honor the production rate limit instead
// of disabling it for tests; each scenario starts with a bounded request budget.
test.beforeEach(async ({ request }, info) => {
  const response = await request.get('/api/health');
  const remaining = Number(response.headers()['x-ratelimit-remaining']);

  if (Number.isFinite(remaining) && remaining < 60) {
    const seconds = Number(response.headers()['x-ratelimit-reset']);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60)
      throw new Error('Unexpected rate-limit reset header');
    info.setTimeout(info.timeout + (seconds + 1) * 1000);
    await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
  }
});

for (const mode of ['confirm', 'people'] as const)
  for (const choice of ['server', 'local'] as const)
    test(`${mode} conflict keeps unrelated edits and resolves ${choice}`, async ({ page }) => {
      if (mode === 'people' && test.info().project.name === 'mobile')
        await page.setViewportSize(phoneViewport);
      await page.goto('/');
      await showSignUp(page);
      await page.getByLabel('이름', { exact: true }).fill('내역충돌시험');

      await page
        .getByLabel('이메일', { exact: true })
        .fill(`tx-conflict-${crypto.randomUUID()}@example.test`);

      await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
      await submitRegistration(page);

      const me = await (await page.request.get('/api/me')).json(),
        group = me.groups[0].id;

      const headers = { origin: 'http://127.0.0.1:4173', 'x-csrf-token': me.csrf };

      const base = {
        issuer: '삼성',
        amount: 9000,
        currency: 'KRW',
        date: seoulDate(new Date()),
        time: '12:30',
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
        (
          await page.request.post(`/api/groups/${group}/transactions`, {
            headers,
            data: {
              transactions: [
                { ...base, clientId: crypto.randomUUID(), merchant: '충돌카페' },
                { ...base, clientId: crypto.randomUUID(), merchant: '편집유지카페', amount: 3000 },
              ],
            },
          })
        ).status(),
      ).toBe(200);

      const read = async () =>
        await (await page.request.get(`/api/groups/${group}/transactions`)).json();
      const original = (await read()).find(
        (row: { merchant: string }) => row.merchant === '충돌카페',
      );

      expect(
        (
          await page.request.post(`/api/groups/${group}/transactions`, {
            headers,
            data: {
              transactions: [
                {
                  ...base,
                  clientId: crypto.randomUUID(),
                  merchant: '연결환불',
                  amount: 1000,
                  kind: 'refund',
                  refundOf: original.id,
                },
              ],
            },
          })
        ).status(),
      ).toBe(200);

      await page.reload();
      await page.getByRole('button', { name: /^분류 확인(?: \d+)?$/ }).click();

      await page
        .getByRole('combobox', { name: '편집유지카페 분류', exact: true })
        .selectOption('교통');

      if (mode === 'confirm')
        await page
          .getByRole('combobox', { name: '충돌카페 분류', exact: true })
          .selectOption('쇼핑');
      else {
        await page.getByRole('button', { name: '소비 내역', exact: true }).click();
        await page.getByLabel('충돌카페 사람 정보 수정', { exact: true }).click();
        const details = page
          .locator('.transaction')
          .filter({ has: page.locator('.transaction-detail strong', { hasText: '충돌카페' }) });

        await details
          .getByRole('combobox', { name: '충돌카페 카드 소유자', exact: true })
          .selectOption(me.user.id);
      }

      const remote =
        mode === 'confirm'
          ? await page.request.patch(`/api/groups/${group}/transactions/${original.id}`, {
              headers,
              data: {
                revision: original.revision,
                category: '식비',
                payerId: null,
                consumerId: me.user.id,
                groupCategoryId: null,
              },
            })
          : await page.request.put(`/api/groups/${group}/transactions/${original.id}/people`, {
              headers,
              data: { revision: original.revision, payerId: null, consumerId: me.user.id },
            });

      expect(remote.status()).toBe(200);

      if (mode === 'confirm')
        await page.getByRole('button', { name: '충돌카페 확인', exact: true }).click();
      else
        await page
          .locator('.transaction')
          .filter({ has: page.locator('.transaction-detail strong', { hasText: '충돌카페' }) })
          .getByRole('button', { name: '사람 정보 저장', exact: true })
          .click();

      const panel = page.getByRole('region', { name: '소비 내역 수정 충돌' });
      await expect(panel).toBeVisible();
      await expect(panel).toBeFocused();
      await expect(panel.getByRole('heading').first()).toBeInViewport();

      await expect(panel.getByText('서버 최신 내역', { exact: true })).toBeVisible();

      if (mode === 'people') {
        const expectChoicesUncovered = async () => {
          await expect(
            page.getByRole('group', { name: '충돌카페 사람 정보', exact: true }),
          ).toHaveCount(0);
          for (const name of ['최신 내역 사용', '요청 값으로 다시 저장'])
            await expect
              .poll(() => takesTapInPlace(panel.getByRole('button', { name, exact: true })))
              .toBe(true);
        };
        await expectChoicesUncovered();

        // Saving again from the reopened sheet conflicts again on the same row.
        await page.getByLabel('충돌카페 사람 정보 수정', { exact: true }).click();
        const repeatedConflict = page.waitForResponse(
          response =>
            response.request().method() === 'PUT' &&
            response.url().includes(`/transactions/${original.id}/people`),
        );
        await page.getByRole('button', { name: '사람 정보 저장', exact: true }).click();
        expect((await repeatedConflict).status()).toBe(409);
        await expectChoicesUncovered();
      }

      if (choice === 'server')
        await panel.getByRole('button', { name: '최신 내역 사용', exact: true }).click();
      else {
        const newer = await page.request.put(
          `/api/groups/${group}/transactions/${original.id}/people`,
          { headers, data: { revision: 2, payerId: me.user.id, consumerId: me.user.id } },
        );
        expect(newer.status()).toBe(200);
        const conflictResponse = page.waitForResponse(
          response =>
            ['PUT', 'PATCH'].includes(response.request().method()) &&
            response.url().includes(`/transactions/${original.id}`),
        );
        await panel.getByRole('button', { name: '요청 값으로 다시 저장', exact: true }).click();
        expect((await conflictResponse).status()).toBe(409);
        await expect(
          panel.getByRole('button', { name: '요청 값으로 다시 저장', exact: true }),
        ).toBeEnabled();
        await page.screenshot({
          path: `reports/transaction-conflict-${mode}-${test.info().project.name}.png`,
          fullPage: true,
        });
        await panel.getByRole('button', { name: '요청 값으로 다시 저장', exact: true }).click();
      }

      await expect(panel).toHaveCount(0);
      await page.getByRole('button', { name: /^분류 확인(?: \d+)?$/ }).click();
      await expect(
        page.getByRole('combobox', { name: '편집유지카페 분류', exact: true }),
      ).toHaveValue('교통');

      const rows = await read(),
        saved = rows.find((row: { id: string }) => row.id === original.id),
        refund = rows.find((row: { refundOf: string | null }) => row.refundOf === original.id);

      expect(rows).toHaveLength(3);
      expect(saved.revision).toBe(choice === 'server' ? 2 : 4);

      const confirmedCategory = choice === 'server' ? '식비' : '쇼핑';
      const category = mode === 'confirm' ? confirmedCategory : '카페';

      expect(saved.category).toBe(category);
      expect(refund.category).toBe(category);

      expect(saved.consumerId).toBe(choice === 'server' ? me.user.id : null);
      expect(refund.consumerId).toBe(saved.consumerId);

      await page.getByRole('button', { name: '나의 다이어리', exact: true }).click();
      await expect(page.locator('.big-money')).toContainText('11,000');

      // The unconfirmed 교통 edit lived only on this screen; after a reload the server's rows are every view's truth.
      const resolved: LedgerRow = {
        ...importedRow('내역충돌시험', { merchant: '충돌카페', amountWon: 9000, category }),
        status: mode === 'confirm' ? 'confirmed' : 'suggested',
        cardHolder: mode === 'people' && choice === 'local' ? '내역충돌시험' : '미확인',
        spender: choice === 'server' ? '내역충돌시험' : '미확인',
      };

      await page.reload();
      await expectLedgerViews(page, {
        state: {
          rows: [
            resolved,
            importedRow('내역충돌시험', {
              merchant: '편집유지카페',
              amountWon: 3000,
              category: '카페',
            }),
            {
              ...resolved,
              merchant: '연결환불',
              amountWon: 1000,
              status: 'suggested',
              refund: true,
            },
          ],
        },
        viewer: '내역충돌시험',
      });
    });
