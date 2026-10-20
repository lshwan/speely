import { test, expect } from '@playwright/test';
import { submitRegistration } from './helpers/registration';

test('explicit encrypted manual draft survives reload and is cleared after exact committed import', async ({
  page,
}) => {
  await page.goto('/');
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
      const r = indexedDB.open('speely-manual-drafts', 1);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });

    try {
      return await new Promise<boolean>((resolve, reject) => {
        const r = db.transaction('drafts').objectStore('drafts').getAll();
        r.onsuccess = () =>
          resolve(
            r.result.length === 1 &&
              !JSON.stringify(r.result).includes('PRIVATE DRAFT CAFE') &&
              !new TextDecoder().decode(r.result[0].ciphertext).includes('PRIVATE DRAFT CAFE'),
          );
        r.onerror = () => reject(r.error);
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
    const m = await import('/app/offline/manual-drafts.ts' as string);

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

    const one = await m.saveManualDraft(owner, group, 0, payload);
    const isolated =
      (await m.loadManualDraft(other, group)).payload === null &&
      (await m.loadManualDraft(owner, other)).payload === null;
    const stale = await rejected(() => m.saveManualDraft(owner, group, 0, payload));
    await m.saveManualDraft(owner, group, one.revision, null);
    const resurrection = await rejected(() =>
      m.saveManualDraft(owner, group, one.revision, payload),
    );
    const deleted = (await m.loadManualDraft(owner, group)).payload === null;
    const current = await m.loadManualDraft(owner, group);
    const before = Date.now;

    try {
      Date.now = () => before() - m.manualDraftLifetime - 1;
      await m.saveManualDraft(owner, group, current.revision, payload);
    } finally {
      Date.now = before;
    }

    const expired = await m.loadManualDraft(owner, group);
    const expiry = expired.payload === null;
    await m.saveManualDraft(owner, group, expired.revision, payload);

    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('speely-manual-drafts', 1);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('drafts', 'readwrite');

        const store = tx.objectStore('drafts'),
          r = store.get(`${owner}:${group}`);

        r.onsuccess = () => {
          const row = r.result;
          row.savedAt++;
          store.put(row);
        };

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }

    const tampering = await rejected(() => m.loadManualDraft(owner, group));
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
