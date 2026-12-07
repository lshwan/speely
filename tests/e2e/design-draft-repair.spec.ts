import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';

for (const newer of [false, true])
  test(
    newer
      ? 'design repair preserves a newly readable draft'
      : 'corrupted design draft repair preserves current editing',
    async ({ page }) => {
      await page.goto('/');
      await showSignUp(page);
      await page.getByLabel('이름', { exact: true }).fill('디자인복구시험');

      await page
        .getByLabel('이메일', { exact: true })
        .fill(`design-repair-${crypto.randomUUID()}@example.test`);

      await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
      await submitRegistration(page);

      await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
      await page.getByRole('button', { name: '저장하기', exact: true }).click();
      await expect(page.locator('.banner.success')).toContainText('저장했어요');

      const me = await (await page.request.get('/api/me')).json(),
        scope = { owner: me.user.id, group: me.groups[0].id };

      const documents = await (
        await page.request.get(`/api/groups/${scope.group}/dashboards`)
      ).json();
      await page.getByRole('button', { name: '디자인 기기에 보관', exact: true }).click();
      const panel = page.getByRole('region', { name: '디자인 초안 보관' });
      await expect(panel.getByRole('status')).toContainText('암호화');

      await page.evaluate(async ({ owner, group }) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open('speely-design-drafts', 1);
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

      await page.reload();
      await expect(panel.getByRole('alert')).toContainText('디자인 초안을 읽지 못했어요');

      await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
      await page.getByRole('combobox', { name: '테마', exact: true }).selectOption('peach');
      await page.getByRole('combobox', { name: '글꼴', exact: true }).selectOption('hand');
      await panel
        .getByRole('button', { name: '읽을 수 없는 디자인 초안 삭제', exact: true })
        .click();
      await panel.getByRole('button', { name: '디자인 초안 삭제 취소', exact: true }).click();
      await expect(
        panel.getByRole('button', { name: '읽을 수 없는 디자인 초안 삭제', exact: true }),
      ).toBeVisible();
      await panel
        .getByRole('button', { name: '읽을 수 없는 디자인 초안 삭제', exact: true })
        .click();

      if (newer)
        await page.evaluate(
          async ({ owner, group, document }) =>
            (await import('/app/offline/design-drafts.ts' as string)).saveDesignDraft(
              owner,
              group,
              1,
              {
                id: document.id,
                revision: document.revision,
                document: { ...document.document, theme: 'sage' },
              },
            ),
          { ...scope, document: documents[0] },
        );

      await panel
        .getByRole('button', { name: '손상된 디자인 초안 삭제 확인', exact: true })
        .click();

      if (newer) {
        await expect(panel.getByRole('alert')).toContainText(
          '지금은 초안을 읽을 수 있어요. 삭제하지 않았어요.',
        );
        await panel.getByRole('button', { name: '디자인 초안 다시 확인', exact: true }).click();
        await expect(
          panel.getByRole('button', { name: '디자인 초안 이어 쓰기', exact: true }),
        ).toBeVisible();
      } else {
        await expect(panel.getByRole('status')).toContainText(
          '읽을 수 없는 디자인 초안을 삭제했어요',
        );
        await panel.getByRole('button', { name: '디자인 기기에 보관', exact: true }).click();
        await expect(panel.getByRole('status')).toContainText('암호화');
      }

      await expect(page.getByRole('combobox', { name: '테마', exact: true })).toHaveValue('peach');
      await expect(page.getByRole('combobox', { name: '글꼴', exact: true })).toHaveValue('hand');
      const value = await page.evaluate(
        async ({ owner, group }) =>
          (
            await (
              await import('/app/offline/design-drafts.ts' as string)
            ).loadDesignDraft(owner, group)
          ).payload,
        scope,
      );

      expect(value.document.theme).toBe(newer ? 'sage' : 'peach');
      expect(value.document.font).toBe(newer ? documents[0].document.font : 'hand');

      expect(
        await (await page.request.get(`/api/groups/${scope.group}/dashboards`)).json(),
      ).toEqual(documents);
    },
  );
