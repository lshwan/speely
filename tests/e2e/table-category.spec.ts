import { test, expect, type Page } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';

// The server's refusal once the account's daily Jev budget is spent (server/model/jev-client.ts).
const jevQuotaMessage = '오늘의 Jev 사용 한도에 도달했어요. 직접 입력하거나 내일 다시 시도하세요.';

async function mapAndApproveTable(page: Page): Promise<void> {
  await page.getByRole('button', { name: '표 구조 확인', exact: true }).click();
  await page.getByRole('combobox', { name: '가맹점 열', exact: true }).selectOption('1');
  await page.getByRole('combobox', { name: '거래 날짜 열', exact: true }).selectOption('2');
  await page.getByRole('combobox', { name: '이용금액 열', exact: true }).selectOption('3');
  await page.getByRole('textbox', { name: '이 표의 카드사', exact: true }).fill('시험카드');
  await page
    .getByRole('combobox', { name: '선택한 행의 거래 종류', exact: true })
    .selectOption('purchase');
  await page.getByRole('button', { name: '날짜·금액을 읽을 수 있는 행 선택', exact: true }).click();
  await page
    .getByLabel('선택·제외한 행, 이용금액, 날짜, 원화 및 거래 종류·할부개월을 확인했습니다.', {
      exact: true,
    })
    .check();
}

for (const scenario of ['success', 'cancel', 'quota'] as const)
  test(`table category suggestion ${scenario}`, async ({ page }) => {
    if (scenario === 'success') test.setTimeout(420000);
    let markStopped = () => {};
    const stopped = new Promise<void>(resolve => {
      markStopped = resolve;
    });

    // The real Jev answers the success scenario; cancel and quota are fault paths it cannot produce on demand.
    if (scenario !== 'success')
      await page.route('**/api/categories/suggest', async route => {
        if (scenario === 'quota')
          return route.fulfill({
            status: 429,
            contentType: 'application/json',
            body: JSON.stringify({ error: jevQuotaMessage }),
          });

        const { merchants } = route.request().postDataJSON();
        // The suggestion answers only after the user stopped it, however long the screenshot takes.
        if (scenario === 'cancel') await stopped;

        await route.fulfill({
          json: {
            model: 'jev-1.13.0',
            categories: merchants.map((merchant: string) => ({
              category: merchant.includes('한식당') ? '식비' : '카페',
              confidence: 0.99,
            })),
          },
        });
      });

    await page.goto('/');
    await showSignUp(page);
    await page.getByLabel('이름', { exact: true }).fill('표 분류 시험');
    await page
      .getByLabel('이메일', { exact: true })
      .fill(`category-${crypto.randomUUID()}@example.test`);
    await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
    await submitRegistration(page);

    const me = await (await page.request.get('/api/me')).json();
    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
    await page
      .getByRole('textbox', { name: '카드 사용 원문', exact: true })
      .fill(
        '가맹점,거래일자,이용금액\n다정 커피전문점,2026-09-09,3000\n다정 커피전문점,2026-09-09,5000\n테스트 한식당,2026-09-09,9000',
      );
    await mapAndApproveTable(page);

    const bodies: string[] = [];

    page.on('request', request => {
      const body = request.postData();
      if (body) bodies.push(body);
    });

    await page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }).click();

    if (scenario === 'cancel') {
      const stop = page.getByRole('button', { name: '분류 제안 중지', exact: true });
      await expect(stop).toBeInViewport();
      await page.screenshot({
        path: `reports/table-category-sticky-${test.info().project.name}.png`,
      });
      await stop.click();
      markStopped();
    }

    if (scenario === 'quota') {
      await expect(page.getByRole('alert')).toHaveText(jevQuotaMessage);
      await expect(page.locator('.draft')).toHaveCount(3);
      for (const category of await page.getByLabel('카테고리', { exact: true }).all())
        await expect(category).toHaveValue('기타');
      await page.getByRole('button', { name: '확인한 내역 3건 등록', exact: true }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);

      const rows = await (
        await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)
      ).json();
      expect(rows.reduce((sum: number, row: { amount: number }) => sum + row.amount, 0)).toBe(
        17000,
      );
      expect(bodies.filter(body => body.includes('merchants'))).toHaveLength(1);
      return;
    }

    if (scenario !== 'success') {
      await expect(page.getByRole('alert')).toContainText('분류 제안을 중지했어요');
      await expect(page.locator('.draft')).toHaveCount(3);
      for (const category of await page.getByLabel('카테고리', { exact: true }).all())
        await expect(category).toHaveValue('기타');

      expect(
        await (await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json(),
      ).toHaveLength(0);

      await mapAndApproveTable(page);
      await page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }).click();
      await expect(page.getByLabel('카테고리', { exact: true }).last()).toHaveValue('식비');
      await expect(page.getByRole('alert')).toHaveCount(0);
      return;
    }

    await expect(page.locator('.draft')).toHaveCount(3, { timeout: 360000 });

    const diagnostics = await page.evaluate(
      async () =>
        (await import('/app/model/category-client.ts' as string)).tableCategoryDiagnostics,
    );
    expect(diagnostics.completed).toBe(true);
    expect(diagnostics.uniqueMerchants).toBe(2);
    expect(diagnostics.chunks).toBeGreaterThan(0);
    await test.info().attach('actual-jev-category-runtime', {
      body: JSON.stringify(diagnostics),
      contentType: 'application/json',
    });

    expect(bodies.map(body => JSON.parse(body))).toEqual([
      {
        merchants: ['다정 커피전문점', '테스트 한식당'],
        batchId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      },
    ]);

    const drafts = page.locator('.draft');
    await expect(
      drafts.nth(0).getByRole('combobox', { name: '카테고리', exact: true }),
    ).toHaveValue('카페');
    await expect(
      drafts.nth(2).getByRole('combobox', { name: '카테고리', exact: true }),
    ).toHaveValue('식비');

    await page.getByRole('button', { name: '확인한 내역 3건 등록', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const rows = await (
      await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)
    ).json();
    expect(rows).toHaveLength(3);
    expect(rows.reduce((sum: number, row: { amount: number }) => sum + row.amount, 0)).toBe(17000);
    expect(
      rows.every((row: { classification: string }) => row.classification === 'suggested'),
    ).toBe(true);
  });
