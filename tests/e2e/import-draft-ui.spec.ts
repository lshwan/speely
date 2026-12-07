import { test, expect, type Request } from '@playwright/test';
import { expectOnlyErasureMetadata } from './helpers/local-only-requests';
import { submitRegistration, showSignUp } from './helpers/registration';

for (const source of ['file', 'paste'] as const)
  test(`${source} raw draft restores without extraction and can be deleted`, async ({ page }) => {
    await page.goto('/');
    await showSignUp(page);
    await page.getByLabel('이름', { exact: true }).fill('가져오기초안시험');

    await page
      .getByLabel('이메일', { exact: true })
      .fill(`import-draft-${crypto.randomUUID()}@example.test`);

    await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
    await submitRegistration(page);

    const raw = '비공개 시험 원문\n카드사 표를 읽기 전의 내용';

    const writes: Request[] = [];

    page.on('request', request => {
      if (request.postData()) writes.push(request);
    });

    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

    if (source === 'file')
      await page
        .locator('input[type=file]')
        .setInputFiles({ name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from(raw) });
    else await page.getByRole('textbox', { name: '카드 사용 원문', exact: true }).fill(raw);

    await page.getByRole('button', { name: '원문과 확인 내역 보관', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('암호화해 보관했어요');

    await page.reload();
    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

    await expect(page.getByRole('textbox', { name: '카드 사용 원문', exact: true })).toHaveValue(
      '',
    );
    await page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }).click();
    await expect(page.getByRole('textbox', { name: '카드 사용 원문', exact: true })).toHaveValue(
      raw,
    );
    await expect(page.locator('.draft')).toHaveCount(0);
    const me = await (await page.request.get('/api/me')).json();
    const stored = await page.evaluate(
      async ({ owner, group }) =>
        (
          await (
            await import('/app/offline/import-drafts.ts' as string)
          ).loadImportDraft(owner, group)
        ).payload,
      { owner: me.user.id, group: me.groups[0].id },
    );
    expect(stored).toMatchObject({ source, raw, drafts: [] });

    await page.reload();
    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

    await page.getByRole('button', { name: '가져오기 초안 삭제', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('초안을 삭제했어요');

    await page.reload();
    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

    await expect(
      page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }),
    ).toHaveCount(0);
    expectOnlyErasureMetadata(writes);
  });
