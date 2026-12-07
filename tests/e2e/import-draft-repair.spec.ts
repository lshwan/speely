import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';

for (const newer of [false, true])
  test(
    newer
      ? 'import repair refuses a newly readable draft'
      : 'corrupted import draft repair preserves current raw input',
    async ({ page }) => {
      await page.goto('/');
      await showSignUp(page);
      await page.getByLabel('이름', { exact: true }).fill('가져오기복구시험');

      await page
        .getByLabel('이메일', { exact: true })
        .fill(`import-repair-${crypto.randomUUID()}@example.test`);

      await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
      await submitRegistration(page);

      const me = await (await page.request.get('/api/me')).json(),
        scope = { owner: me.user.id, group: me.groups[0].id };

      await page.evaluate(async ({ owner, group }) => {
        const importDrafts = await import('/app/offline/import-drafts.ts' as string);
        await importDrafts.saveImportDraft(owner, group, 0, {
          raw: 'OLD PRIVATE RAW',
          source: 'paste',
          drafts: [],
        });

        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open('speely-import-drafts', 1);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });

        try {
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction('drafts', 'readwrite'),
              store = tx.objectStore('drafts'),
              get = store.get(`${owner}:${group}`);

            get.onsuccess = () =>
              store.put({ ...get.result, ciphertext: new Uint8Array([1, 2, 3]).buffer });
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error);
          });
        } finally {
          db.close();
        }
      }, scope);

      await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
      await expect(page.getByRole('alert')).toContainText('가져오기 초안을 읽지 못했어요');
      await page
        .getByRole('textbox', { name: '카드 사용 원문', exact: true })
        .fill('CURRENT PRIVATE RAW');
      await page
        .getByRole('button', { name: '읽을 수 없는 가져오기 초안 삭제', exact: true })
        .click();

      if (newer)
        await page.evaluate(
          async ({ owner, group }) =>
            (await import('/app/offline/import-drafts.ts' as string)).saveImportDraft(
              owner,
              group,
              1,
              { raw: 'NEW READABLE RAW', source: 'file', drafts: [] },
            ),
          scope,
        );

      await page
        .getByRole('button', { name: '손상된 가져오기 초안 삭제 확인', exact: true })
        .click();

      if (newer) {
        await expect(
          page.getByText(
            '지금은 초안을 읽을 수 있어요. 삭제하지 않았어요. 초안 다시 확인을 눌러 주세요.',
            { exact: true },
          ),
        ).toBeVisible();
        await page.getByRole('button', { name: '가져오기 초안 다시 확인', exact: true }).click();
        await expect(
          page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }),
        ).toBeVisible();
      } else {
        await expect(page.getByRole('status')).toContainText(
          '읽을 수 없는 가져오기 초안을 삭제했어요',
        );
        await page.getByRole('button', { name: '원문과 확인 내역 보관', exact: true }).click();
        await expect(page.getByRole('status')).toContainText('암호화해 보관했어요');
      }

      await expect(page.getByRole('textbox', { name: '카드 사용 원문', exact: true })).toHaveValue(
        'CURRENT PRIVATE RAW',
      );
      const value = await page.evaluate(
        async ({ owner, group }) =>
          (
            await (
              await import('/app/offline/import-drafts.ts' as string)
            ).loadImportDraft(owner, group)
          ).payload,
        scope,
      );
      expect(value.raw).toBe(newer ? 'NEW READABLE RAW' : 'CURRENT PRIVATE RAW');
      expect(
        await (await page.request.get(`/api/groups/${scope.group}/transactions`)).json(),
      ).toHaveLength(0);
    },
  );
