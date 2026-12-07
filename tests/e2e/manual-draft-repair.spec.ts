import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';

for (const newer of [false, true])
  test(
    newer
      ? 'repair preserves a readable draft written after the error'
      : 'corrupted draft can be explicitly discarded without losing current input',
    async ({ page }) => {
      await page.goto('/');
      await showSignUp(page);
      await page.getByLabel('이름', { exact: true }).fill('초안복구시험');
      await page
        .getByLabel('이메일', { exact: true })
        .fill(`draft-repair-${crypto.randomUUID()}@example.test`);

      await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
      await submitRegistration(page);

      const me = await (await page.request.get('/api/me')).json(),
        scope = { owner: me.user.id, group: me.groups[0].id };

      await page.evaluate(async ({ owner, group }) => {
        const manualDrafts = await import('/app/offline/manual-drafts.ts' as string);

        await manualDrafts.saveManualDraft(owner, group, 0, {
          clientId: crypto.randomUUID(),
          merchant: 'ORIGINAL DRAFT',
          issuer: '',
          amount: '',
          date: '',
          time: '',
          installments: '1',
          kind: 'purchase',
          category: '기타',
          groupCategoryId: null,
          refundOf: null,
          payerId: null,
          consumerId: null,
        });

        await new Promise<void>((resolve, reject) => {
          const request = indexedDB.open('speely-manual-drafts', 1);
          request.onerror = () => reject(request.error);

          request.onsuccess = () => {
            const db = request.result,
              tx = db.transaction('drafts', 'readwrite'),
              store = tx.objectStore('drafts'),
              get = store.get(`${owner}:${group}`);

            get.onsuccess = () => {
              store.put({ ...get.result, ciphertext: new Uint8Array([0, 1, 2]).buffer });
            };

            tx.oncomplete = () => {
              db.close();
              resolve();
            };

            tx.onabort = () => {
              db.close();
              reject(tx.error);
            };
          };
        });
      }, scope);

      await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
      await page.getByRole('button', { name: '직접 기록', exact: true }).click();
      await expect(page.getByRole('alert')).toContainText('초안을 열지 못했어요');
      await page.getByLabel('어디에서', { exact: true }).fill('CURRENT INPUT');
      await page.getByRole('button', { name: '읽을 수 없는 초안 삭제', exact: true }).click();

      if (newer)
        await page.evaluate(async ({ owner, group }) => {
          const manualDrafts = await import('/app/offline/manual-drafts.ts' as string);

          await manualDrafts.saveManualDraft(owner, group, 1, {
            clientId: crypto.randomUUID(),
            merchant: 'NEW READABLE DRAFT',
            issuer: '',
            amount: '',
            date: '',
            time: '',
            installments: '1',
            kind: 'purchase',
            category: '기타',
            groupCategoryId: null,
            refundOf: null,
            payerId: null,
            consumerId: null,
          });
        }, scope);

      await page.getByRole('button', { name: '읽을 수 없는 초안 삭제 확인', exact: true }).click();

      if (newer) {
        await expect(
          page.getByText(
            '지금은 초안을 읽을 수 있어요. 삭제하지 않았어요. 초안 다시 확인을 눌러 주세요.',
            { exact: true },
          ),
        ).toBeVisible();
        await page.getByRole('button', { name: '초안 다시 확인', exact: true }).click();
        await expect(
          page.getByRole('button', { name: '보관한 초안 이어 쓰기', exact: true }),
        ).toBeVisible();
      } else {
        await expect(
          page.getByRole('button', { name: '작성 중인 기록 보관', exact: true }),
        ).toBeEnabled();
        const cleared = await page.evaluate(
          async ({ owner, group }) =>
            (await import('/app/offline/manual-drafts.ts' as string)).loadManualDraft(owner, group),
          scope,
        );
        expect(cleared).toEqual({ revision: 2, payload: null });

        const stale = await page.evaluate(async ({ owner, group }) => {
          try {
            await (
              await import('/app/offline/manual-drafts.ts' as string)
            ).saveManualDraft(owner, group, 1, null);
            return false;
          } catch {
            return true;
          }
        }, scope);

        expect(stale).toBe(true);
        await page.getByRole('button', { name: '작성 중인 기록 보관', exact: true }).click();
        await expect(page.getByRole('status')).toContainText('초안을 보관했어요');
      }

      await expect(page.getByLabel('어디에서', { exact: true })).toHaveValue('CURRENT INPUT');
      const saved = await page.evaluate(
        async ({ owner, group }) =>
          (
            await (
              await import('/app/offline/manual-drafts.ts' as string)
            ).loadManualDraft(owner, group)
          ).payload.merchant,
        scope,
      );
      expect(saved).toBe(newer ? 'NEW READABLE DRAFT' : 'CURRENT INPUT');
      expect(
        await (await page.request.get(`/api/groups/${scope.group}/transactions`)).json(),
      ).toHaveLength(0);
    },
  );
