import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { openPreviewRows } from './helpers/import-steps';

test('stored native model output is checked before review', async ({ page }) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('기기 결과 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`stored-output-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  await expect(
    page.getByRole('heading', { name: '우리의 소비 다이어리', exact: true }),
  ).toBeVisible();

  let writes = 0;

  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/transactions'))
      writes++;
  });

  await page.evaluate(async () => {
    const { default: React } = await import('/node_modules/.vite/deps/react.js' as string),
      { default: ReactDOM } = await import(
        '/node_modules/.vite/deps/react-dom_client.js' as string
      ),
      { ImportDialog } = await import('/app/import/ImportDialog.tsx' as string);

    const me = await (await fetch('/api/me')).json();
    const api = await import('/app/api.ts' as string);
    api.setCsrf(me.csrf);

    const raw = '삼성 승인 5,000원 카페 2026-09-08 12:00';

    const row = {
      issuer: '삼성',
      merchant: '카페',
      amount: 5000,
      currency: 'KRW',
      date: '2026-09-08',
      time: '12:00',
      kind: 'purchase',
      installments: 1,
      category: '카페',
      evidence: {
        issuer: '삼성',
        merchant: '카페',
        amount: '5,000원',
        date: '2026-09-08',
        time: '12:00',
        kind: '승인',
      },
    };

    const container = document.createElement('div');
    document.body.append(container);
    const root = ReactDOM.createRoot(container);

    root.render(
      React.createElement(ImportDialog, {
        open: true,
        group: me.groups[0].id,
        userId: me.user.id,
        rows: [],
        members: [me.user],
        groupCategories: [],
        categoryConsent: { status: 'agreed' },
        onClose: () => root.unmount(),
        onDone: () => root.unmount(),
        initialCapture: {
          id: crypto.randomUUID(),
          source: 'sms',
          sourceId: 'synthetic',
          receivedAt: Date.now(),
          raw,
          modelOutput: JSON.stringify({ transactions: [row] }),
        },
      }),
    );
  });

  const dialog = page.getByRole('dialog');
  await openPreviewRows(page);
  await expect(dialog.getByRole('textbox', { name: '가맹점', exact: true })).toHaveValue('카페');

  await expect(dialog.getByRole('textbox', { name: '금액', exact: true })).toHaveValue('5,000');
  expect(writes).toBe(0);

  await dialog.getByRole('button', { name: '확인한 내역 1건 등록', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toBe(1);

  const rows = await page.evaluate(async () => {
    const me = await (await fetch('/api/me')).json();
    return (await fetch(`/api/groups/${me.groups[0].id}/transactions`)).json();
  });

  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ merchant: '카페', amount: 5000 });
});

for (const complete of [false, true])
  test(`section envelope review requires all results (complete=${complete})`, async ({ page }) => {
    await page.goto('/');
    await showSignUp(page);
    await page.getByLabel('이름', { exact: true }).fill('구간 결과 시험');
    await page
      .getByLabel('이메일', { exact: true })
      .fill(`section-output-${crypto.randomUUID()}@example.test`);
    await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
    await submitRegistration(page);

    await expect(
      page.getByRole('heading', { name: '우리의 소비 다이어리', exact: true }),
    ).toBeVisible();

    let writes = 0;

    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/transactions'))
        writes++;
    });

    await page.evaluate(async complete => {
      const { default: React } = await import('/node_modules/.vite/deps/react.js' as string),
        { default: ReactDOM } = await import(
          '/node_modules/.vite/deps/react-dom_client.js' as string
        ),
        { ImportDialog } = await import('/app/import/ImportDialog.tsx' as string);

      const me = await (await fetch('/api/me')).json();
      const api = await import('/app/api.ts' as string);
      api.setCsrf(me.csrf);

      const sources: string[] = [],
        outputs: string[] = [];

      for (let i = 0; i < 4; i++) {
        const amount = (i + 5) * 1000,
          merchant = `합성카페${i}`,
          evidence = {
            issuer: '삼성',
            merchant,
            amount: `${i + 5},000원`,
            date: '2026-09-08',
            time: '12:00',
            kind: '승인',
          };

        sources.push(`삼성 승인 ${evidence.amount} ${merchant} 2026-09-08 12:00`);

        outputs.push(
          JSON.stringify({
            transactions: [
              {
                issuer: '삼성',
                merchant,
                amount,
                currency: 'KRW',
                date: '2026-09-08',
                time: '12:00',
                kind: 'purchase',
                installments: 1,
                category: '카페',
                evidence,
              },
            ],
          }),
        );
      }

      const container = document.createElement('div');
      document.body.append(container);
      const root = ReactDOM.createRoot(container);

      root.render(
        React.createElement(ImportDialog, {
          open: true,
          group: me.groups[0].id,
          userId: me.user.id,
          rows: [],
          members: [me.user],
          groupCategories: [],
          categoryConsent: { status: 'agreed' },
          onClose: () => root.unmount(),
          onDone: () => root.unmount(),
          initialCapture: {
            id: crypto.randomUUID(),
            source: 'sms',
            sourceId: 'synthetic-sections',
            receivedAt: Date.now(),
            raw: sources.join('\n\n'),
            modelOutput: JSON.stringify({
              format: 'sections-v1',
              outputs: complete ? outputs : outputs.slice(0, 3),
            }),
          },
        }),
      );
    }, complete);

    const dialog = page.getByRole('dialog');

    if (!complete) {
      await expect(dialog.getByRole('alert')).toContainText('저장된 읽기 결과를 열지 못했어요');
      await expect(dialog.getByRole('button', { name: /확인한 내역 \d+건 등록/ })).toHaveCount(0);
      expect(writes).toBe(0);
      return;
    }

    await expect(dialog.locator('.draft')).toHaveCount(4);
    await openPreviewRows(page);
    await expect(dialog.getByRole('textbox', { name: '금액', exact: true })).toHaveCount(4);
    expect(writes).toBe(0);

    for (let i = 0; i < 4; i++)
      await expect(dialog.getByRole('textbox', { name: '금액', exact: true }).nth(i)).toHaveValue(
        `${i + 5},000`,
      );

    await dialog.getByRole('button', { name: '확인한 내역 4건 등록', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(writes).toBe(1);

    const rows = await page.evaluate(async () => {
      const me = await (await fetch('/api/me')).json();
      return (await fetch(`/api/groups/${me.groups[0].id}/transactions`)).json();
    });

    expect(rows).toHaveLength(4);
    expect(
      rows
        .map((row: { amount: number }) => row.amount)
        .sort((left: number, right: number) => left - right),
    ).toEqual([5000, 6000, 7000, 8000]);
  });
