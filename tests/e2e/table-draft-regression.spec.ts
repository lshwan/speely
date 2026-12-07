import { suggestEveryCategoryAsOther } from './helpers/category-suggestions';
import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';

for (const scenario of ['reviewed', 'raw-only', 'lost-response', 'newer-unrelated'] as const)
  test(`table draft beyond row 100: ${scenario}`, async ({ page }) => {
    let retryAt = 0;

    page.on('response', response => {
      if (response.status() === 429 && response.url().includes('/api/')) {
        const seconds = Number(response.headers()['retry-after']);
        if (Number.isFinite(seconds) && seconds >= 0 && seconds <= 60)
          retryAt = Date.now() + (seconds + 1) * 1000;
      }
    });

    await page.goto('/');
    await showSignUp(page);
    await page.getByLabel('이름', { exact: true }).fill('표 초안 시험');

    await page
      .getByLabel('이메일', { exact: true })
      .fill(`table-draft-${crypto.randomUUID()}@example.test`);

    await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
    await submitRegistration(page);

    const me = await (await page.request.get('/api/me')).json(),
      scope = { owner: me.user.id, group: me.groups[0].id };

    const open = async () => {
      const button = page.getByRole('button', { name: '소비 가져오기', exact: true }).first(),
        retry = page
          .getByRole('button', { name: '연결 다시 시도', exact: true })
          .or(page.getByRole('button', { name: '소비 내역 다시 불러오기', exact: true }));

      await expect(button.or(retry)).toBeVisible();

      if (await retry.isVisible()) {
        // Only recover an observed server rate limit; do not hide other startup errors.
        expect(retryAt).toBeGreaterThan(0);
        const delay = Math.max(0, retryAt - Date.now());
        test.setTimeout(test.info().timeout + delay + 5000);

        await new Promise(resolve => setTimeout(resolve, delay));
        await retry.click();
        await expect(button).toBeVisible();
      }

      await button.click();
    };

    const load = () =>
      page.evaluate(
        async ({ owner, group }) =>
          await (
            await import('/app/offline/import-drafts.ts' as string)
          ).loadImportDraft(owner, group),
        scope,
      );
    const raw = [
      '가맹점,거래일자,이용금액',
      ...Array.from({ length: 100 }, () => ',,'),
      '합성가게,2026-09-09,3000',
    ].join('\n');

    await open();
    await page.locator('input[type=file]').setInputFiles({
      name: 'synthetic-long-table.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(raw),
    });

    if (scenario === 'raw-only') {
      await page.getByRole('button', { name: '원문과 확인 내역 보관', exact: true }).click();
      await expect(page.getByRole('status')).toContainText('암호화해 보관했어요');
    }

    await page.getByRole('button', { name: '표 구조 확인', exact: true }).click();
    await suggestEveryCategoryAsOther(page);

    await page.getByRole('combobox', { name: '가맹점 열', exact: true }).selectOption('1');
    await page.getByRole('combobox', { name: '거래 날짜 열', exact: true }).selectOption('2');
    await page.getByRole('combobox', { name: '이용금액 열', exact: true }).selectOption('3');

    await page.getByRole('textbox', { name: '이 표의 카드사', exact: true }).fill('시험카드');
    await page
      .getByRole('combobox', { name: '선택한 행의 거래 종류', exact: true })
      .selectOption('purchase');

    await page
      .getByRole('button', { name: '날짜·금액을 읽을 수 있는 행 선택', exact: true })
      .click();
    await expect(page.getByLabel('102행 포함', { exact: true })).toBeChecked();

    await page
      .getByLabel('선택·제외한 행, 이용금액, 날짜, 원화 및 거래 종류·할부개월을 확인했습니다.', {
        exact: true,
      })
      .check();

    await page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }).click();
    await expect(page.locator('.draft')).toHaveCount(1);

    if (scenario !== 'raw-only') {
      await page.getByRole('button', { name: '원문과 확인 내역 보관', exact: true }).click();
      await expect(page.getByRole('status')).toContainText('암호화해 보관했어요');

      expect((await load()).payload.drafts[0]).toMatchObject({
        sectionIndex: 102,
        sectionCount: 102,
        amount: 3000,
      });

      await page.reload();
      await open();
      await page.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }).click();
      await expect(page.getByRole('spinbutton', { name: '금액', exact: true })).toHaveValue('3000');
    }

    const lost = scenario === 'lost-response' || scenario === 'newer-unrelated';
    let dropped = false;

    if (lost)
      await page.route('**/api/groups/*/transactions', async route => {
        if (route.request().method() !== 'POST' || dropped) return route.continue();
        dropped = true;
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        await route.abort('failed');
      });

    await page.getByRole('button', { name: '확인한 내역 1건 등록', exact: true }).click();

    if (lost) {
      await expect(
        page.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }),
      ).toBeVisible();

      if (scenario === 'newer-unrelated')
        await page.evaluate(async ({ owner, group }) => {
          const importDrafts = await import('/app/offline/import-drafts.ts' as string);
          const previous = await importDrafts.loadImportDraft(owner, group);
          await importDrafts.saveImportDraft(owner, group, previous.revision, {
            source: 'file',
            raw: '새로운 별도 초안',
            drafts: [],
          });
        }, scope);

      await page.reload();
      await open();
      await page.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }).click();
    }

    await expect(page.getByRole('dialog')).toHaveCount(0);

    const stored = await load();

    if (scenario === 'newer-unrelated') expect(stored.payload.raw).toBe('새로운 별도 초안');
    else expect(stored.payload).toBeNull();

    await page.reload();
    const rows = await (await page.request.get(`/api/groups/${scope.group}/transactions`)).json();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      merchant: '합성가게',
      amount: 3000,
      date: '2026-09-09',
      source: 'file',
    });
  });
