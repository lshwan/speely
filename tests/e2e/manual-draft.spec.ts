import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';

test('explicit encrypted manual draft survives reload and is cleared after exact committed import', async ({
  page,
}) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('초안복구시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`manual-draft-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  const open = async () => {
    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
    await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  };

  await open();
  await page.getByLabel('어디에서', { exact: true }).fill('PRIVATE DRAFT CAFE');
  // Partial input can be saved without satisfying transaction form validation.
  await page.getByRole('button', { name: '작성 중인 기록 보관', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('이 기기에 초안을 보관했어요');

  const encrypted = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('speely-manual-drafts', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    try {
      return await new Promise<boolean>((resolve, reject) => {
        const request = db.transaction('drafts').objectStore('drafts').getAll();
        request.onsuccess = () =>
          resolve(
            request.result.length === 1 &&
              !JSON.stringify(request.result).includes('PRIVATE DRAFT CAFE') &&
              !new TextDecoder()
                .decode(request.result[0].ciphertext)
                .includes('PRIVATE DRAFT CAFE'),
          );
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  });

  expect(encrypted).toBe(true);

  await page.reload();
  await open();

  await page.getByRole('button', { name: '보관한 초안 이어 쓰기', exact: true }).click();
  await expect(page.getByLabel('어디에서', { exact: true })).toHaveValue('PRIVATE DRAFT CAFE');
  await expect(page.getByLabel('금액', { exact: true })).toHaveValue('');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill('9100');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.reload();
  await expect(page.locator('.big-money')).toContainText('9,100');
  await open();

  await expect(
    page.getByRole('button', { name: '보관한 초안 이어 쓰기', exact: true }),
  ).toHaveCount(0);
  await expect(page.getByLabel('어디에서', { exact: true })).toHaveValue('');
  const me = await (await page.request.get('/api/me')).json();
  const rows = await (await page.request.get(`/api/groups/${me.groups[0].id}/transactions`)).json();

  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ merchant: 'PRIVATE DRAFT CAFE', amount: 9100 });
});

test('manual draft encryption rejects stale writes, resurrection and metadata tampering and expires old payloads', async ({
  page,
}) => {
  await page.goto('/');

  const checks = await page.evaluate(async () => {
    const manualDrafts = await import('/app/offline/manual-drafts.ts' as string);

    const owner = crypto.randomUUID(),
      other = crypto.randomUUID(),
      group = crypto.randomUUID();

    const payload = {
      clientId: crypto.randomUUID(),
      merchant: 'SECRET DRAFT',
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
    };

    const rejected = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        return false;
      } catch {
        return true;
      }
    };

    const one = await manualDrafts.saveManualDraft(owner, group, 0, payload);
    const isolated =
      (await manualDrafts.loadManualDraft(other, group)).payload === null &&
      (await manualDrafts.loadManualDraft(owner, other)).payload === null;
    const stale = await rejected(() => manualDrafts.saveManualDraft(owner, group, 0, payload));
    await manualDrafts.saveManualDraft(owner, group, one.revision, null);
    const resurrection = await rejected(() =>
      manualDrafts.saveManualDraft(owner, group, one.revision, payload),
    );
    const deleted = (await manualDrafts.loadManualDraft(owner, group)).payload === null;
    const current = await manualDrafts.loadManualDraft(owner, group);
    const before = Date.now;

    try {
      Date.now = () => before() - manualDrafts.manualDraftLifetime - 1;
      await manualDrafts.saveManualDraft(owner, group, current.revision, payload);
    } finally {
      Date.now = before;
    }

    const expired = await manualDrafts.loadManualDraft(owner, group);
    const expiry = expired.payload === null;
    await manualDrafts.saveManualDraft(owner, group, expired.revision, payload);

    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('speely-manual-drafts', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('drafts', 'readwrite');

        const store = tx.objectStore('drafts'),
          request = store.get(`${owner}:${group}`);

        request.onsuccess = () => {
          const row = request.result;
          row.savedAt++;
          store.put(row);
        };

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }

    const tampering = await rejected(() => manualDrafts.loadManualDraft(owner, group));
    return { isolated, stale, resurrection, deleted, expiry, tampering };
  });

  expect(checks).toEqual({
    isolated: true,
    stale: true,
    resurrection: true,
    deleted: true,
    expiry: true,
    tampering: true,
  });
});
