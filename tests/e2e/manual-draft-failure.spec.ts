import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';

for (const recover of [true, false])
  test(
    recover
      ? 'draft retry preserves current edits'
      : 'manual import still commits while draft storage stays unavailable',
    async ({ page }) => {
      await page.goto('/');
      await showSignUp(page);
      await page.getByLabel('이름', { exact: true }).fill('초안장애시험');
      await page
        .getByLabel('이메일', { exact: true })
        .fill(`draft-failure-${crypto.randomUUID()}@example.test`);

      await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
      await submitRegistration(page);

      const me = await (await page.request.get('/api/me')).json();

      await page.evaluate(
        async ({ owner, group }) => {
          const manualDrafts = await import('/app/offline/manual-drafts.ts' as string);

          await manualDrafts.saveManualDraft(owner, group, 0, {
            clientId: crypto.randomUUID(),
            merchant: 'OLD SAVED DRAFT',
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

          const state = window as unknown as { draftUnavailable: boolean };
          state.draftUnavailable = true;

          const original = IDBFactory.prototype.open;

          IDBFactory.prototype.open = function (name, version) {
            if (name === 'speely-manual-drafts' && state.draftUnavailable)
              throw new DOMException('Synthetic draft-only storage failure', 'UnknownError');

            return version === undefined
              ? original.call(this, name)
              : original.call(this, name, version);
          };
        },
        { owner: me.user.id, group: me.groups[0].id },
      );

      await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
      await page.getByRole('button', { name: '직접 기록', exact: true }).click();
      await expect(page.getByRole('alert')).toContainText('초안을 열지 못했어요');
      await page.getByLabel('어디에서', { exact: true }).fill('NEW MANUAL RECORD');
      await expect(
        page.getByRole('button', { name: '작성 중인 기록 보관', exact: true }),
      ).toBeDisabled();

      if (recover) {
        await page.evaluate(() => {
          (window as unknown as { draftUnavailable: boolean }).draftUnavailable = false;
        });

        await page.getByRole('button', { name: '초안 다시 확인', exact: true }).click();
        await expect(
          page.getByRole('button', { name: '보관한 초안 이어 쓰기', exact: true }),
        ).toBeVisible();
        await expect(page.getByLabel('어디에서', { exact: true })).toHaveValue('NEW MANUAL RECORD');
        await expect(page.getByRole('alert')).toHaveCount(0);
      }

      await page.getByLabel('카드·결제 수단', { exact: true }).fill('우리');
      await page.getByLabel('금액', { exact: true }).fill('6800');
      await page.getByRole('button', { name: '기록 저장', exact: true }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      const rows = await (
        await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)
      ).json();

      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ merchant: 'NEW MANUAL RECORD', amount: 6800 });

      await page.evaluate(() => {
        (window as unknown as { draftUnavailable: boolean }).draftUnavailable = false;
      });

      const saved = await page.evaluate(
        async ({ owner, group }) =>
          (
            await (
              await import('/app/offline/manual-drafts.ts' as string)
            ).loadManualDraft(owner, group)
          ).payload.merchant,
        { owner: me.user.id, group: me.groups[0].id },
      );
      expect(saved).toBe('OLD SAVED DRAFT');
    },
  );
