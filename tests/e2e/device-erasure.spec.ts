import { test, expect, type Page } from '@playwright/test';
import { registerWithRetry } from './helpers/registration';
import { e2eOrigin } from './helpers/e2e-servers';
import { waitForDeletionResultBudget } from './helpers/route-budget';

const origin = e2eOrigin(),
  password = 'test-password-123!';

async function register(page: Page) {
  const email = `device-${crypto.randomUUID()}@example.test`;
  const registered = await registerWithRetry(() =>
    page.request.post('/api/auth/register', {
      headers: { origin },
      data: { name: '기기 삭제 시험', email, password },
    }),
  );

  const owner = (await registered.json()).user.id,
    me = await (await page.request.get('/api/me')).json();

  return { owner, group: me.groups[0].id, email };
}

async function openAndLink(page: Page) {
  const linked = page.waitForResponse(
    response =>
      response.url().endsWith('/api/account/device-erasure-key') && response.status() === 200,
  );

  await page.goto('/');
  await linked;
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
}

async function seed(page: Page, scope: { owner: string; group: string }, raw: string) {
  await page.evaluate(
    async ({ scope, raw }) => {
      const importDrafts = await import('/app/offline/import-drafts.ts' as string);
      await importDrafts.saveImportDraft(scope.owner, scope.group, 0, {
        raw,
        source: 'paste',
        drafts: [],
      });
    },
    { scope, raw },
  );
}

const draft = (page: Page, scope: { owner: string; group: string }) =>
  page.evaluate(async scope => {
    const importDrafts = await import('/app/offline/import-drafts.ts' as string);
    return (await importDrafts.loadImportDraft(scope.owner, scope.group)).payload;
  }, scope);

// Inspect committed storage directly: loading a draft can try to recreate its
// encryption key while erasure is committing, and is correctly refused.
const erasedDraftState = (page: Page, owner: string) =>
  page.evaluate(async owner => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open('speely-import-drafts', 1);
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });

    try {
      return await new Promise<{ rows: number; hasKey: boolean; deleted: boolean }>(
        (resolve, reject) => {
          const tx = db.transaction(['drafts', 'keys'], 'readonly');

          const rows = tx.objectStore('drafts').getAll(),
            key = tx.objectStore('keys').get(owner),
            deleted = tx.objectStore('keys').get(`deleted:${owner}`);

          tx.oncomplete = () =>
            resolve({
              rows: rows.result.filter(row => row.ownerId === owner).length,
              hasKey: !!key.result,
              deleted: deleted.result === true,
            });

          tx.onabort = () => reject(tx.error);
          tx.onerror = () => reject(tx.error);
        },
      );
    } finally {
      db.close();
    }
  }, owner);

const erased = { rows: 0, hasKey: false, deleted: true };

async function removeRemotely(page: Page, email: string) {
  const login = await page.request.post('/api/auth/login', {
    headers: { origin },
    data: { email, password },
  });
  expect(login.status()).toBe(200);

  const csrf = (await login.json()).csrf;
  const removed = await page.request.post('/api/account/delete', {
    headers: { origin, 'x-csrf-token': csrf },
    data: { currentPassword: password, confirmation: '계정과 데이터 삭제' },
  });
  expect(removed.status()).toBe(200);
}

test.beforeEach(async ({ request }) => {
  await waitForDeletionResultBudget(request);
});

test('another device deletion clears linked local drafts after unavailable proof recovers, without treating failure as deletion', async ({
  page,
  browser,
}) => {
  const account = await register(page);
  await openAndLink(page);
  await seed(page, account, '원격 삭제할 합성 초안');

  const remote = await browser.newContext();

  try {
    const remotePage = await remote.newPage();

    await page.route('**/api/account/deletion-result', route =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'synthetic unavailable proof' }),
      }),
    );

    await removeRemotely(remotePage, account.email);
    await page.reload();

    await expect(page.locator('.auth-form form')).toBeVisible();
    expect((await draft(page, account))?.raw).toBe('원격 삭제할 합성 초안');
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).filter(key => key.startsWith('speely-deletion-attempt:')),
      ),
    ).toEqual([]);

    await page.unroute('**/api/account/deletion-result');
    await page.reload();

    await expect.poll(() => erasedDraftState(page, account.owner)).toEqual(erased);
    await expect(page.getByRole('heading', { name: '다시 만나 반가워요' })).toBeVisible();
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).filter(key => key.startsWith('speely-device-erasure:')),
      ),
    ).toEqual([]);
  } finally {
    await remote.close();
  }
});

const sessionEndedNotice = '로그인이 끝나 로그아웃됐어요. 다시 로그인해 주세요.';

async function expectErasedToSignIn(page: Page, owner: string) {
  await expect.poll(() => erasedDraftState(page, owner)).toEqual(erased);
  await expect(page.getByRole('heading', { name: '다시 만나 반가워요' })).toBeVisible();
  await expect(
    page.locator('.auth-form form').getByRole('button', { name: '로그인', exact: true }),
  ).toBeVisible();
  await expect(page.getByText(sessionEndedNotice)).toHaveCount(0);
}

test('another device deletion found by the check while signed in erases and opens sign-up, without a session-ended notice', async ({
  page,
  browser,
}) => {
  const account = await register(page);
  await openAndLink(page);
  await seed(page, account, '열린 앱에서 원격 삭제할 초안');

  const remote = await browser.newContext();

  try {
    await removeRemotely(await remote.newPage(), account.email);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));

    await expectErasedToSignIn(page, account.owner);
  } finally {
    await remote.close();
  }
});

test('another device deletion first seen as a refused request still erases and opens sign-up', async ({
  page,
  browser,
}) => {
  const account = await register(page);
  await openAndLink(page);
  await seed(page, account, '거절 뒤 원격 삭제할 초안');

  const remote = await browser.newContext();

  try {
    await page.route('**/api/account/deletion-result', route =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'synthetic unavailable proof' }),
      }),
    );
    await removeRemotely(await remote.newPage(), account.email);

    // Settings asks the server for the email status, which the deleted account's session cannot read.
    await page
      .getByRole('button', { name: /^설정( 열기)?$/ })
      .filter({ visible: true })
      .click();
    await expect(page.locator('.auth-form form')).toBeVisible();

    await page.unroute('**/api/account/deletion-result');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));

    await expectErasedToSignIn(page, account.owner);
  } finally {
    await remote.close();
  }
});

test('ordinary logout and a negative proof preserve local drafts', async ({ page }) => {
  const account = await register(page);
  await openAndLink(page);
  await seed(page, account, '세션 만료에도 보존');

  const me = await (await page.request.get('/api/me')).json();
  expect(
    (
      await page.request.post('/api/auth/logout', { headers: { origin, 'x-csrf-token': me.csrf } })
    ).status(),
  ).toBe(200);
  const checked = page.waitForResponse(
    response =>
      response.url().endsWith('/api/account/deletion-result') && response.status() === 200,
  );

  await page.reload();
  expect(await (await checked).json()).toEqual({ completed: false });

  await expect(page.locator('.auth-form form')).toBeVisible();
  expect((await draft(page, account))?.raw).toBe('세션 만료에도 보존');
  expect(
    await page.evaluate(() => localStorage.getItem('speely-account-erasure-owner')),
  ).toBeNull();
});

test('defers a previous account erasure while another account edits, then preserves its draft after logout cleanup', async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  let retryAt = 0;

  page.on('response', response => {
    if (response.url().endsWith('/api/account/deletion-result') && response.status() === 429) {
      const seconds = Number(response.headers()['retry-after']);
      if (Number.isFinite(seconds)) retryAt = Date.now() + seconds * 1000 + 250;
    }
  });

  const previous = await register(page);
  await openAndLink(page);
  await seed(page, previous, '이전 계정 초안');

  const current = await register(page);
  await openAndLink(page);
  await seed(page, current, '새 계정 보존 초안');

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();

  await page.getByLabel('어디에서', { exact: true }).fill('새 계정 미저장 편집');

  const remote = await browser.newContext();

  try {
    await removeRemotely(await remote.newPage(), previous.email);
    const checked = page.waitForResponse(
      response =>
        response.url().endsWith('/api/account/deletion-result') && response.status() === 200,
    );

    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await checked;

    await expect(page.getByLabel('어디에서', { exact: true })).toHaveValue('새 계정 미저장 편집');
    expect((await draft(page, previous))?.raw).toBe('이전 계정 초안');
    const me = await (await page.request.get('/api/me')).json();
    expect(
      (
        await page.request.post('/api/auth/logout', {
          headers: { origin, 'x-csrf-token': me.csrf },
        })
      ).status(),
    ).toBe(200);
    await page.reload();

    // Multiple saved accounts are checked one per foreground event/timer.
    await expect
      .poll(
        async () => {
          const delay = retryAt - Date.now();
          if (delay > 0) await page.waitForTimeout(delay);

          await page.evaluate(() => window.dispatchEvent(new Event('online')));
          return erasedDraftState(page, previous.owner);
        },
        { timeout: 90000, intervals: [1000] },
      )
      .toEqual(erased);

    expect((await draft(page, current))?.raw).toBe('새 계정 보존 초안');
  } finally {
    await remote.close();
  }
});

test('lost registration response retries the same durable device capability after reload', async ({
  page,
}) => {
  const account = await register(page),
    bodies: unknown[] = [];

  let first = true;

  await page.route('**/api/account/device-erasure-key', async route => {
    bodies.push(route.request().postDataJSON());
    const response = await route.fetch();
    expect(response.status()).toBe(200);

    if (first) {
      first = false;
      await route.abort('failed');
    } else await route.fulfill({ response });
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();

  await expect.poll(() => bodies.length).toBe(1);
  const restored = page.waitForResponse(
    response =>
      response.url().endsWith('/api/account/device-erasure-key') && response.status() === 200,
  );

  await page.reload();
  await restored;

  expect(bodies).toHaveLength(2);
  expect(bodies[1]).toEqual(bodies[0]);
  expect(bodies[0]).toMatchObject({ ownerId: account.owner });

  expect(Object.keys(bodies[0] as object).sort()).toEqual(['ownerId', 'receiptToken']);
  expect(
    await page.evaluate(
      () =>
        Object.keys(localStorage).filter(key => key.startsWith('speely-device-erasure:')).length,
    ),
  ).toBe(1);
});

test('device capability storage failure sends no registration and preserves local draft storage', async ({
  page,
}) => {
  const account = await register(page);
  let requests = 0;

  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;

    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('speely-device-erasure:'))
        throw new DOMException('synthetic quota', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  });

  await page.route('**/api/account/device-erasure-key', async route => {
    requests++;
    await route.continue();
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();

  await seed(page, account, '연결 실패에도 보존');
  await page
    .getByRole('button', { name: /^설정( 열기)?$/ })
    .filter({ visible: true })
    .click();
  await expect(
    page.getByText('다른 기기의 탈퇴 확인 연결을 마치지 못했어요. 연결 후 다시 확인합니다.', {
      exact: true,
    }),
  ).toBeVisible();

  expect(requests).toBe(0);
  expect((await draft(page, account))?.raw).toBe('연결 실패에도 보존');
});
