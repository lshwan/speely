import { test, expect } from '@playwright/test';

test('encrypted import storage preserves raw and review edits with isolated revision and expiry', async ({
  page,
}) => {
  await page.goto('/');

  const checks = await page.evaluate(async () => {
    const importDrafts = await import('/app/offline/import-drafts.ts' as string),
      manual = await import('/app/offline/manual-drafts.ts' as string);

    const owner = crypto.randomUUID(),
      group = crypto.randomUUID(),
      other = crypto.randomUUID();

    const row = {
      issuer: '삼성',
      merchant: '수정한 가맹점',
      amount: 4800,
      currency: 'KRW',
      date: '2026-09-09',
      time: '12:30',
      kind: 'purchase',
      installments: 1,
      category: '카페',
      evidence: {
        issuer: '삼성',
        merchant: '원래 가맹점',
        amount: '5,000원',
        date: '2026-09-09',
        time: '12:30',
        kind: '승인',
      },
      payerId: null,
      consumerId: null,
      groupCategoryId: null,
      refundOf: null,
      sourceExcerpt: 'PRIVATE RAW 5,000원',
      sectionIndex: 1,
      sectionCount: 1,
      clientId: crypto.randomUUID(),
      sourceKey: 'a'.repeat(64),
      issues: ['금액 확인'],
    };

    const payload = { raw: 'PRIVATE RAW 5,000원\n한글 원문', source: 'file', drafts: [row] };
    const saved = await importDrafts.saveImportDraft(owner, group, 0, payload);
    const roundTrip =
      JSON.stringify((await importDrafts.loadImportDraft(owner, group)).payload) ===
      JSON.stringify(payload);
    const isolated =
      (await importDrafts.loadImportDraft(other, group)).payload === null &&
      (await importDrafts.loadImportDraft(owner, other)).payload === null &&
      (await manual.loadManualDraft(owner, group)).payload === null;

    const rejected = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        return false;
      } catch {
        return true;
      }
    };

    const stale = await rejected(() => importDrafts.saveImportDraft(owner, group, 0, payload));
    const readableProtected = await rejected(() =>
      importDrafts.discardUnreadableImportDraft(owner, group),
    );
    const invalidSource = await rejected(() =>
      importDrafts.saveImportDraft(owner, group, 1, { ...payload, source: 'sms' }),
    );
    const oversized = await rejected(() =>
      importDrafts.saveImportDraft(owner, group, 1, { ...payload, raw: 'a'.repeat(12001) }),
    );

    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('speely-import-drafts', 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    let ciphertextOnly = false;

    try {
      const stored = await new Promise<Record<string, unknown>>((resolve, reject) => {
        const req = db.transaction('drafts').objectStore('drafts').get(`${owner}:${group}`);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });

      ciphertextOnly =
        stored.ciphertext instanceof ArrayBuffer &&
        (stored.ciphertext as ArrayBuffer).byteLength > 0 &&
        !('payload' in stored) &&
        !JSON.stringify(stored).includes('PRIVATE RAW');
    } finally {
      db.close();
    }

    const deleted = await importDrafts.saveImportDraft(owner, group, saved.revision, null);
    const resurrection = await rejected(() =>
      importDrafts.saveImportDraft(owner, group, saved.revision, payload),
    );

    const now = Date.now;

    try {
      Date.now = () => now() - importDrafts.importDraftLifetime - 1;
      await importDrafts.saveImportDraft(owner, group, deleted.revision, payload);
    } finally {
      Date.now = now;
    }

    const expired = (await importDrafts.loadImportDraft(owner, group)).payload === null;

    return {
      roundTrip,
      isolated,
      stale,
      readableProtected,
      invalidSource,
      oversized,
      ciphertextOnly,
      resurrection,
      expired,
    };
  });

  expect(checks).toEqual({
    roundTrip: true,
    isolated: true,
    stale: true,
    readableProtected: true,
    invalidSource: true,
    oversized: true,
    ciphertextOnly: true,
    resurrection: true,
    expired: true,
  });
});
