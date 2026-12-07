import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { seoulDate } from '../../domain/ledger';
import { expectLedgerViews, importedRow } from './helpers/ledger-views';

for (const newer of [false, true])
  test(
    newer
      ? 'import retry preserves a newer unrelated draft'
      : 'lost import response retry clears its matching draft once',
    async ({ page }) => {
      await page.goto('/');
      await showSignUp(page);
      await page.getByLabel('이름', { exact: true }).fill('가져오기응답시험');

      await page
        .getByLabel('이메일', { exact: true })
        .fill(`import-loss-${crypto.randomUUID()}@example.test`);

      await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
      await submitRegistration(page);

      const me = await (await page.request.get('/api/me')).json(),
        scope = { owner: me.user.id, group: me.groups[0].id };

      const purchaseDate = seoulDate(new Date());

      // Reviewed extraction fixture only: this test isolates persistence, not model inference.
      await page.evaluate(
        async ({ owner, group, purchaseDate }) => {
          const hash = async (text: string) =>
            Array.from(
              new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
            )
              .map(byte => byte.toString(16).padStart(2, '0'))
              .join('');

          const raw = 'PRIVATE IMPORT RAW 4,800원',
            sourceHash = await hash(`paste:${raw}`);

          const row = {
            issuer: '삼성',
            merchant: '응답유실가맹점',
            amount: 4800,
            currency: 'KRW',
            date: purchaseDate,
            time: '12:30',
            kind: 'purchase',
            installments: 1,
            category: '카페',
            evidence: {
              issuer: '삼성',
              merchant: '응답유실가맹점',
              amount: '4,800원',
              date: purchaseDate,
              time: '12:30',
              kind: '승인',
            },
            payerId: null,
            consumerId: null,
            groupCategoryId: null,
            refundOf: null,
            sourceExcerpt: raw,
            sectionIndex: 1,
            sectionCount: 1,
            clientId: crypto.randomUUID(),
            sourceKey: await hash(`speely-import-v1:${sourceHash}:0`),
            issues: [],
          };

          await (
            await import('/app/offline/import-drafts.ts' as string)
          ).saveImportDraft(owner, group, 0, { raw, source: 'paste', drafts: [row] });
        },
        { ...scope, purchaseDate },
      );

      let dropped = false;

      await page.route('**/api/groups/*/transactions', async route => {
        if (route.request().method() !== 'POST' || dropped) return route.continue();

        dropped = true;
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        await route.abort('failed');
      });

      await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
      await page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }).click();
      await page.getByRole('button', { name: '확인한 내역 1건 등록', exact: true }).click();
      await expect(
        page.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }),
      ).toBeVisible();
      expect(
        await (await page.request.get(`/api/groups/${scope.group}/transactions`)).json(),
      ).toHaveLength(1);

      if (newer)
        await page.evaluate(
          async ({ owner, group }) =>
            (await import('/app/offline/import-drafts.ts' as string)).saveImportDraft(
              owner,
              group,
              1,
              { raw: 'NEW UNRELATED PRIVATE RAW', source: 'file', drafts: [] },
            ),
          scope,
        );

      await page.reload();
      await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

      await page.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }).click();

      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.locator('.big-money')).toContainText('4,800');
      await expectLedgerViews(page, {
        state: {
          rows: [
            importedRow('가져오기응답시험', {
              merchant: '응답유실가맹점',
              amountWon: 4800,
              category: '카페',
            }),
          ],
        },
        viewer: '가져오기응답시험',
      });

      const rows = await (await page.request.get(`/api/groups/${scope.group}/transactions`)).json();
      expect(rows).toHaveLength(1);
      expect(rows[0].amount).toBe(4800);

      const stored = await page.evaluate(
        async ({ owner, group }) =>
          (
            await (
              await import('/app/offline/import-drafts.ts' as string)
            ).loadImportDraft(owner, group)
          ).payload,
        scope,
      );

      if (newer) expect(stored.raw).toBe('NEW UNRELATED PRIVATE RAW');
      else expect(stored).toBeNull();

      await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
      await expect(
        page.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }),
      ).toHaveCount(0);
    },
  );
