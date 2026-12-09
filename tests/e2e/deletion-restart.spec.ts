import { test, expect, type Page } from '@playwright/test';
import { e2eOrigin } from './helpers/e2e-servers';
import { waitForDeletionResultBudget } from './helpers/route-budget';

const origin = e2eOrigin(),
  password = 'test-password-123!';

async function register(page: Page, name: string) {
  const data = { name, email: `restart-${crypto.randomUUID()}@example.test`, password };
  let response = await page.request.post('/api/auth/register', { headers: { origin }, data });

  for (let attempt = 0; response.status() === 429 && attempt < 2; attempt++) {
    const header = response.headers()['retry-after'];
    const seconds = Number(header);

    if (!header || !Number.isFinite(seconds) || seconds < 0 || seconds > 60)
      throw new Error('Unexpected registration retry header');
    test.info().setTimeout(test.info().timeout + (seconds + 1) * 1000);
    console.log(`Registration throttled; honoring Retry-After ${seconds}s`);
    await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
    response = await page.request.post('/api/auth/register', { headers: { origin }, data });
  }

  expect(response.status()).toBe(200);
  const owner = (await response.json()).user.id;

  const group = (await (await page.request.get('/api/me')).json()).groups[0].id;
  return { owner, group };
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

async function lostDelete(page: Page) {
  let received: (value: { status: number; retryAfter: string | undefined }) => void = () => {};

  await page.route('**/api/account/delete', async route => {
    const response = await route.fetch();
    const status = response.status();

    if (status === 429) await route.fulfill({ response });
    else {
      expect(status).toBe(200);
      await route.abort('failed');
    }

    received({ status, retryAfter: response.headers()['retry-after'] });
  });

  await page.route('**/api/account/deletion-result', route => route.abort('failed'));
  await page
    .getByRole('button', { name: /^설정( 열기)?$/ })
    .filter({ visible: true })
    .click();
  await page.getByRole('button', { name: '계정 탈퇴', exact: true }).click();
  const panel = page.getByRole('region', { name: '계정 탈퇴' });
  await panel.getByRole('button', { name: '탈퇴 전 삭제 내용 확인' }).click();
  let deleted = false;

  for (let attempt = 0; attempt < 3; attempt++) {
    await panel.getByLabel('탈퇴 확인 비밀번호').fill(password);
    await panel.getByRole('checkbox').check();

    const result = new Promise<{ status: number; retryAfter: string | undefined }>(resolve => {
      received = resolve;
    });
    await panel.getByRole('button', { name: '계정과 데이터 삭제', exact: true }).click();
    const response = await result;

    if (response.status === 200) {
      deleted = true;
      break;
    }

    const seconds = Number(response.retryAfter);

    if (!response.retryAfter || !Number.isFinite(seconds) || seconds < 0 || seconds > 60)
      throw new Error('Unexpected deletion retry header');

    test.info().setTimeout(test.info().timeout + (seconds + 1) * 1000);
    console.log(`Deletion throttled; honoring Retry-After ${seconds}s`);
    await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
  }

  expect(deleted).toBe(true);
  await expect(panel.getByRole('alert')).toContainText('삭제 여부가 아직 확실하지 않습니다');
}

test.beforeEach(async ({ request }) => {
  await waitForDeletionResultBudget(request);
});

test('recovers a committed deletion after reload and closing the original tab before its result could be checked', async ({
  page,
}) => {
  const scope = await register(page, '새로고침 시험');
  await page.goto('/');

  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();

  await seed(page, scope, '재시작 합성 초안');
  await lostDelete(page);

  const metadata = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter(key => key.startsWith('speely-deletion-attempt:'))
      .map(key => JSON.parse(localStorage.getItem(key) ?? 'null')),
  );

  expect(metadata).toHaveLength(1);
  expect(Object.keys(metadata[0]).sort()).toEqual(['ownerId', 'receiptToken']);
  expect(metadata[0].ownerId).toBe(scope.owner);
  expect(metadata[0].receiptToken).toMatch(/^[a-f0-9]{64}$/);

  await page.unroute('**/api/account/deletion-result');
  await page.reload();

  await expect(page.getByRole('region', { name: '이전 탈퇴 요청 확인' })).toBeVisible();

  const resumed = await page.context().newPage();
  await page.close();
  await resumed.goto('/');

  const notice = resumed.getByRole('region', { name: '이전 탈퇴 요청 확인' });
  await expect(notice).toBeVisible();

  await notice.screenshot({ path: `reports/deletion-restart-${test.info().project.name}.png` });
  await notice.getByRole('button', { name: '이전 탈퇴 결과 확인' }).click();

  await expect(notice).toHaveCount(0);
  await expect(resumed.getByRole('heading', { name: '다시 만나 반가워요' })).toBeVisible();

  expect(
    await resumed.evaluate(async scope => {
      const importDrafts = await import('/app/offline/import-drafts.ts' as string);
      return (await importDrafts.loadImportDraft(scope.owner, scope.group)).payload;
    }, scope),
  ).toBeNull();

  expect(
    await resumed.evaluate(() =>
      Object.keys(localStorage).filter(key => key.startsWith('speely-deletion-attempt:')),
    ),
  ).toEqual([]);
});

test('recovers a previous account deletion while preserving a different signed-in account and its draft', async ({
  page,
}) => {
  const deleted = await register(page, '탈퇴 계정');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();

  await seed(page, deleted, '삭제할 합성 초안');
  await lostDelete(page);

  const kept = await register(page, '남길 계정');

  await seed(page, kept, '보존할 합성 초안');
  await page.unroute('**/api/account/deletion-result');
  await page.reload();

  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
  await page
    .getByRole('region', { name: '이전 탈퇴 요청 확인' })
    .getByRole('button', { name: '이전 탈퇴 결과 확인' })
    .click();
  await expect(page.getByRole('region', { name: '이전 탈퇴 요청 확인' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();
  expect((await (await page.request.get('/api/me')).json()).user.id).toBe(kept.owner);

  expect(
    await page.evaluate(
      async ({ deleted, kept }) => {
        const importDrafts = await import('/app/offline/import-drafts.ts' as string);

        return {
          deleted: (await importDrafts.loadImportDraft(deleted.owner, deleted.group)).payload,
          kept: (await importDrafts.loadImportDraft(kept.owner, kept.group)).payload.raw,
        };
      },
      { deleted, kept },
    ),
  ).toEqual({ deleted: null, kept: '보존할 합성 초안' });
});

test('does not send a deletion when the recovery record cannot be persisted', async ({ page }) => {
  const scope = await register(page, '저장 실패 시험');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '우리의 소비 다이어리' })).toBeVisible();

  await seed(page, scope, '보존할 초안');
  let requests = 0;

  await page.route('**/api/account/delete', async route => {
    requests++;
    await route.continue();
  });

  await page.evaluate(() => {
    const original = Storage.prototype.setItem;

    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('speely-deletion-attempt:'))
        throw new DOMException('synthetic quota', 'QuotaExceededError');
      return original.call(this, key, value);
    };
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

  await expect(panel.getByRole('alert')).toContainText('삭제 요청을 보내지 않았어요');
  expect(requests).toBe(0);

  expect((await page.request.get('/api/me')).status()).toBe(200);

  expect(
    await page.evaluate(async scope => {
      const importDrafts = await import('/app/offline/import-drafts.ts' as string);
      return (await importDrafts.loadImportDraft(scope.owner, scope.group)).payload.raw;
    }, scope),
  ).toBe('보존할 초안');
});
