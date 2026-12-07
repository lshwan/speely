import { registerWithRetry } from './helpers/registration';
import { test, expect } from '@playwright/test';
import { e2eOrigin } from './helpers/e2e-servers';
import { waitForDeletionResultBudget } from './helpers/route-budget';
import { seedTransactions, selectLedger } from './helpers/ledger-accounts';
import { expectLedgerViews, importedRow } from './helpers/ledger-views';

const origin = e2eOrigin(),
  password = 'test-password-123!';

test.beforeEach(async ({ request }) => {
  await waitForDeletionResultBudget(request);
});

test('deletes from settings, removes local drafts and leaves the family ledger accessible', async ({
  page,
  browser,
}) => {
  const email = `delete-${crypto.randomUUID()}@example.test`;
  const registered = await registerWithRetry(() =>
    page.request.post('/api/auth/register', {
      headers: { origin },
      data: { name: '탈퇴 시험', email, password },
    }),
  );

  expect(registered.status()).toBe(200);
  const leavingMember = await registered.json();

  const me = await (await page.request.get('/api/me')).json(),
    group = me.groups[0].id;

  const family = await browser.newContext();

  try {
    const familyMember = await (
      await registerWithRetry(() =>
        family.request.post(`${origin}/api/auth/register`, {
          headers: { origin },
          data: {
            name: '남은 가족',
            email: `family-${crypto.randomUUID()}@example.test`,
            password,
          },
        }),
      )
    ).json();
    const invite = await (
      await page.request.post(`/api/groups/${group}/invites`, {
        headers: { origin, 'x-csrf-token': leavingMember.csrf },
      })
    ).json();
    expect(
      (
        await family.request.post(`${origin}/api/invites/join`, {
          headers: { origin, 'x-csrf-token': familyMember.csrf },
          data: { token: invite.token },
        })
      ).status(),
    ).toBe(200);
    await seedTransactions(page.request, {
      writer: leavingMember,
      groupId: group,
      rows: [{ merchant: '탈퇴자 기록', amount: 5000 }],
    });
    await seedTransactions(family.request, {
      writer: familyMember,
      groupId: group,
      rows: [{ merchant: '가족 기록', amount: 3000, consumerId: leavingMember.user.id }],
    });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();

    await page.evaluate(
      async ({ owner, group }) => {
        const importDrafts = await import('/app/offline/import-drafts.ts' as string);
        await importDrafts.saveImportDraft(owner, group, 0, {
          raw: '합성 카드 원문',
          source: 'paste',
          drafts: [],
        });
      },
      { owner: leavingMember.user.id, group },
    );

    await page
      .getByRole('button', { name: /^설정( 열기)?$/ })
      .filter({ visible: true })
      .click();
    await page.getByRole('button', { name: '계정 탈퇴', exact: true }).click();
    const panel = page.getByRole('region', { name: '계정 탈퇴' });
    await panel.getByRole('button', { name: '탈퇴 전 삭제 내용 확인' }).click();
    await panel.getByLabel('나의 가계부의 다음 관리자').selectOption(familyMember.user.id);
    await panel.getByLabel('탈퇴 확인 비밀번호').fill(password);
    await panel.getByRole('checkbox').check();
    await panel.screenshot({
      path: `reports/account-deletion-confirm-${test.info().project.name}.png`,
    });
    await panel.getByRole('button', { name: '계정과 데이터 삭제', exact: true }).click();
    await expect(page.getByRole('heading', { name: '다시 만나 반가워요' })).toBeVisible();
    // The user ended this session themselves: nothing tells them it ended.
    await expect(page.getByText('로그인이 끝나 로그아웃됐어요', { exact: false })).toHaveCount(0);
    expect((await page.request.get('/api/me')).status()).toBe(401);
    const remaining = await (await family.request.get(`${origin}/api/me`)).json();
    expect(remaining.groups.find((listed: { id: string }) => listed.id === group).ownerId).toBe(
      familyMember.user.id,
    );

    // The new owner's ledger keeps only their own row, no longer naming the deleted member as its spender.
    const familyPage = await family.newPage();
    await familyPage.goto(`${origin}/`);
    await familyPage.locator('.app').waitFor();
    await selectLedger(familyPage, group);
    await expectLedgerViews(familyPage, {
      state: { rows: [importedRow('남은 가족', { merchant: '가족 기록', amountWon: 3000 })] },
      viewer: '남은 가족',
    });

    const cleaned = await page.evaluate(
      async ({ owner, group }) => {
        const importDrafts = await import('/app/offline/import-drafts.ts' as string);
        return (
          (await importDrafts.loadImportDraft(owner, group)).payload === null &&
          localStorage.getItem('speely-account-erasure-owner') === null
        );
      },
      { owner: leavingMember.user.id, group },
    );

    expect(cleaned).toBe(true);
    await page.screenshot({
      path: `reports/account-deletion-${test.info().project.name}.png`,
      fullPage: true,
    });
  } finally {
    await family.close();
  }
});

test('erases only the selected owner across all five stores and rejects stale and fresh writes', async ({
  page,
}) => {
  await page.goto('/');

  const result = await page.evaluate(async () => {
    const cleanup = await import('/app/account/deleted-account-storage.ts' as string);

    const imports = await import('/app/offline/import-drafts.ts' as string),
      manual = await import('/app/offline/manual-drafts.ts' as string),
      design = await import('/app/offline/design-drafts.ts' as string);

    const outbox = await import('/app/offline/import-outbox.ts' as string),
      saves = await import('/app/offline/design-save-queue.ts' as string),
      templates = await import('/domain/templates.ts' as string);

    const owner = crypto.randomUUID(),
      other = crypto.randomUUID(),
      group = crypto.randomUUID();

    const draft = { raw: '합성 원문', source: 'paste', drafts: [] };

    const manualDraft = {
      clientId: crypto.randomUUID(),
      merchant: '합성',
      issuer: '시험',
      amount: '3000',
      date: '2026-09-09',
      time: '12:00',
      installments: '1',
      kind: 'purchase',
      category: '카페',
      groupCategoryId: null,
      refundOf: null,
      payerId: null,
      consumerId: null,
    };

    const designDraft = {
      id: crypto.randomUUID(),
      revision: 0,
      document: templates.template('paper'),
    };

    const transaction = {
      clientId: crypto.randomUUID(),
      merchant: '합성',
      issuer: '시험',
      amount: 3000,
      date: '2026-09-09',
      time: '12:00',
      installments: 1,
      kind: 'purchase',
      category: '카페',
      currency: 'KRW',
      classification: 'suggested',
      source: 'manual',
      sourceKey: null,
      refundOf: null,
    };

    const request = (id: string) => ({
      id: crypto.randomUUID(),
      ownerId: id,
      groupId: group,
      revision: 0,
      createdAt: Date.now(),
      payload: { transactions: [transaction], resolutions: [], captureId: null },
    });

    for (const id of [owner, other]) {
      await imports.saveImportDraft(id, group, 0, draft);
      await manual.saveManualDraft(id, group, 0, manualDraft);
      await design.saveDesignDraft(id, group, 0, designDraft);

      await outbox.savePendingImport(request(id));
      await saves.savePendingDesign({ ...request(id), payload: designDraft });
    }

    await cleanup.deleteLocalAccountStorage(owner);
    await cleanup.deleteLocalAccountStorage(owner);

    const blocked = [];

    for (const write of [
      () => imports.saveImportDraft(owner, group, 0, draft),
      () => manual.saveManualDraft(owner, group, 1, manualDraft),
      () => design.saveDesignDraft(owner, group, 0, designDraft),
      () => outbox.savePendingImport(request(owner)),
      () => saves.savePendingDesign({ ...request(owner), payload: designDraft }),
    ]) {
      try {
        await write();
        blocked.push(false);
      } catch {
        blocked.push(true);
      }
    }

    const empty =
      (await imports.loadImportDraft(owner, group)).payload === null &&
      (await manual.loadManualDraft(owner, group)).payload === null &&
      (await design.loadDesignDraft(owner, group)).payload === null &&
      (await outbox.listPendingImports(owner, group)).length === 0 &&
      (await saves.loadDesignSaves(owner, group)).length === 0;
    const preserved =
      (await imports.loadImportDraft(other, group)).payload.raw === draft.raw &&
      (await manual.loadManualDraft(other, group)).payload.merchant === manualDraft.merchant &&
      (await design.loadDesignDraft(other, group)).payload.id === designDraft.id &&
      (await outbox.listPendingImports(other, group)).length === 1 &&
      (await saves.loadDesignSaves(other, group)).length === 1;
    return { blocked, empty, preserved };
  });

  expect(result).toEqual({ blocked: [true, true, true, true, true], empty: true, preserved: true });
});

test('resumes pending device erasure after reload before allowing another login', async ({
  page,
}) => {
  await page.goto('/');

  const scope = await page.evaluate(async () => {
    const owner = crypto.randomUUID(),
      group = crypto.randomUUID(),
      importDrafts = await import('/app/offline/import-drafts.ts' as string);

    await importDrafts.saveImportDraft(owner, group, 0, {
      raw: '중단된 삭제의 합성 초안',
      source: 'paste',
      drafts: [],
    });

    localStorage.setItem('speely-account-erasure-owner', owner);
    return { owner, group };
  });

  await page.reload();
  await expect(page.getByRole('heading', { name: '다시 만나 반가워요' })).toBeVisible();

  expect(
    await page.evaluate(async ({ owner, group }) => {
      const importDrafts = await import('/app/offline/import-drafts.ts' as string);
      return (
        (await importDrafts.loadImportDraft(owner, group)).payload === null &&
        localStorage.getItem('speely-account-erasure-owner') === null
      );
    }, scope),
  ).toBe(true);
});

test('recovers actual committed deletion when its HTTP response is lost and result lookup initially fails', async ({
  page,
}) => {
  const email = `lost-deletion-${crypto.randomUUID()}@example.test`;
  const registered = await registerWithRetry(() =>
    page.request.post('/api/auth/register', {
      headers: { origin },
      data: { name: '응답 유실 시험', email, password },
    }),
  );

  expect(registered.status()).toBe(200);
  const owner = (await registered.json()).user.id;

  const group = (await (await page.request.get('/api/me')).json()).groups[0].id;

  await page.goto('/');
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();

  await page.evaluate(
    async ({ owner, group }) => {
      const importDrafts = await import('/app/offline/import-drafts.ts' as string);
      await importDrafts.saveImportDraft(owner, group, 0, {
        raw: '응답 유실 합성 초안',
        source: 'paste',
        drafts: [],
      });
    },
    { owner, group },
  );

  let committed = false,
    lookups = 0;

  await page.route('**/api/account/delete', async route => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    committed = true;
    await route.abort('failed');
  });

  await page.route('**/api/account/deletion-result', async route => {
    if (++lookups === 1) await route.abort('failed');
    else await route.continue();
  });

  await page
    .getByRole('button', { name: /^설정( 열기)?$/ })
    .filter({ visible: true })
    .click();
  await page.getByRole('button', { name: '계정 탈퇴', exact: true }).click();
  const panel = page.getByRole('region', { name: '계정 탈퇴' });
  await panel.getByRole('button', { name: '탈퇴 전 삭제 내용 확인' }).click();

  await panel.getByLabel('탈퇴 확인 비밀번호').fill(password);
  await panel.getByRole('checkbox').check();

  await panel.getByRole('button', { name: '계정과 데이터 삭제', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('삭제 여부가 아직 확실하지 않습니다');
  expect(committed).toBe(true);

  expect(
    await page.evaluate(
      async ({ owner, group }) => {
        const importDrafts = await import('/app/offline/import-drafts.ts' as string);
        return (await importDrafts.loadImportDraft(owner, group)).payload.raw;
      },
      { owner, group },
    ),
  ).toBe('응답 유실 합성 초안');

  await panel.getByRole('button', { name: '삭제 결과 다시 확인' }).click();
  await expect(page.getByRole('heading', { name: '다시 만나 반가워요' })).toBeVisible();
  expect((await page.request.get('/api/me')).status()).toBe(401);

  expect(
    await page.evaluate(
      async ({ owner, group }) => {
        const importDrafts = await import('/app/offline/import-drafts.ts' as string);
        return (await importDrafts.loadImportDraft(owner, group)).payload;
      },
      { owner, group },
    ),
  ).toBeNull();

  expect(lookups).toBe(2);
});

test('keeps local drafts when the deletion never reached the server and allows a verified retry', async ({
  page,
}) => {
  const registered = await registerWithRetry(() =>
    page.request.post('/api/auth/register', {
      headers: { origin },
      data: { name: '미전송 시험', email: `unsent-${crypto.randomUUID()}@example.test`, password },
    }),
  );

  expect(registered.status()).toBe(200);
  const owner = (await registered.json()).user.id;

  const group = (await (await page.request.get('/api/me')).json()).groups[0].id;

  await page.goto('/');
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();

  await page.evaluate(
    async ({ owner, group }) => {
      const importDrafts = await import('/app/offline/import-drafts.ts' as string);
      await importDrafts.saveImportDraft(owner, group, 0, {
        raw: '미전송 합성 초안',
        source: 'paste',
        drafts: [],
      });
    },
    { owner, group },
  );

  let sends = 0;

  await page.route('**/api/account/delete', async route => {
    if (++sends === 1) await route.abort('failed');
    else await route.continue();
  });

  await page
    .getByRole('button', { name: /^설정( 열기)?$/ })
    .filter({ visible: true })
    .click();
  await page.getByRole('button', { name: '계정 탈퇴', exact: true }).click();
  const panel = page.getByRole('region', { name: '계정 탈퇴' });
  await panel.getByRole('button', { name: '탈퇴 전 삭제 내용 확인' }).click();

  await panel.getByLabel('탈퇴 확인 비밀번호').fill(password);
  await panel.getByRole('checkbox').check();

  await panel.getByRole('button', { name: '계정과 데이터 삭제', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('삭제 여부가 아직 확실하지 않습니다');
  await panel.getByRole('button', { name: '삭제 결과 다시 확인' }).click();
  await expect(panel.getByRole('alert')).toContainText('삭제 완료 기록을 아직 확인하지 못했어요');
  expect((await page.request.get('/api/me')).status()).toBe(200);

  expect(
    await page.evaluate(
      async ({ owner, group }) => {
        const importDrafts = await import('/app/offline/import-drafts.ts' as string);
        return (await importDrafts.loadImportDraft(owner, group)).payload.raw;
      },
      { owner, group },
    ),
  ).toBe('미전송 합성 초안');

  let throttled = 0;

  for (let attempt = 0; attempt < 3; attempt++) {
    await panel.getByLabel('탈퇴 확인 비밀번호').fill(password);
    await panel.getByRole('checkbox').check();

    const received = page.waitForResponse(candidate =>
      candidate.url().endsWith('/api/account/delete'),
    );
    await panel.getByRole('button', { name: '계정과 데이터 삭제', exact: true }).click();
    const response = await received;

    if (response.status() !== 429) {
      expect(response.status()).toBe(200);
      break;
    }

    throttled++;
    const seconds = Number(response.headers()['retry-after']);

    expect(Number.isFinite(seconds) && seconds >= 0 && seconds <= 60).toBe(true);
    test.info().setTimeout(test.info().timeout + (seconds + 1) * 1000);
    await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
  }

  await expect(page.getByRole('heading', { name: '다시 만나 반가워요' })).toBeVisible();

  expect(sends).toBe(2 + throttled);
  expect((await page.request.get('/api/me')).status()).toBe(401);
});

test('a refusal that lands while the deletion response is on its way leaves no ended-session notice', async ({
  page,
}) => {
  const email = `delete-race-${crypto.randomUUID()}@example.test`;
  await registerWithRetry(() =>
    page.request.post('/api/auth/register', {
      headers: { origin },
      data: { name: '탈퇴 중 거절', email, password },
    }),
  );
  await page.goto('/');
  await expect(page.locator('.big-money')).toHaveText('0원');

  let releaseDeletion: () => void = () => {};
  const deletionHeld = new Promise<void>(resolve => {
    releaseDeletion = resolve;
  });
  let deletionCommitted = false;
  await page.route('**/api/account/delete', async route => {
    const response = await route.fetch();
    deletionCommitted = true;
    await deletionHeld;
    await route.fulfill({ response });
  });

  await page
    .getByRole('button', { name: /^설정( 열기)?$/ })
    .filter({ visible: true })
    .click();
  await page.getByRole('button', { name: '계정 탈퇴', exact: true }).click();
  const panel = page.getByRole('region', { name: '계정 탈퇴' });
  await panel.getByRole('button', { name: '탈퇴 전 삭제 내용 확인' }).click();
  await panel.getByLabel('탈퇴 확인 비밀번호').fill(password);
  await panel.getByRole('checkbox').check();
  await panel.getByRole('button', { name: '계정과 데이터 삭제', exact: true }).click();
  await expect.poll(() => deletionCommitted).toBe(true);

  // Another request of the deleted session (on Android, the capture check) is refused first.
  await page.evaluate(async () => {
    const { apiGet } = await import('/app/api.ts' as string);
    const { accountSummarySchema } = await import('/domain/contracts.ts' as string);
    await apiGet(accountSummarySchema, '/me').catch(() => undefined);
  });
  await expect(page.locator('.auth-form form')).toBeVisible();
  await expect(page.getByRole('status')).toContainText('로그인이 끝나 로그아웃됐어요');
  releaseDeletion();

  await expect(page.getByRole('heading', { name: '다시 만나 반가워요' })).toBeVisible();
  await expect(page.getByText('로그인이 끝나 로그아웃됐어요', { exact: false })).toHaveCount(0);
});
