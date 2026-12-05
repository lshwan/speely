import { test, expect } from '@playwright/test';

// Records are sealed here by hand in the format devices already hold, so a change to the
// stores' database names, versions, record fields or additional data fails this spec.
test('offline stores read records sealed in the format devices already hold, and write that format', async ({
  page,
}) => {
  await page.goto('/');

  const checks = await page.evaluate(async () => {
    const manualDrafts = await import('/app/offline/manual-drafts.ts' as string),
      designDrafts = await import('/app/offline/design-drafts.ts' as string),
      outbox = await import('/app/offline/import-outbox.ts' as string),
      designSaves = await import('/app/offline/design-save-queue.ts' as string),
      { template } = await import('/domain/templates.ts' as string);

    type StoredRecord = Record<string, unknown> & {
      iv: Uint8Array<ArrayBuffer>;
      ciphertext: ArrayBuffer;
    };

    const encoder = new TextEncoder();

    const requestResult = <Stored>(request: IDBRequest<Stored>) =>
      new Promise<Stored>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });

    const openDatabase = (name: string, rows: string) =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('keys');
          request.result.createObjectStore(rows, { keyPath: 'id' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });

    const writeAll = (database: IDBDatabase, writes: (transaction: IDBTransaction) => void) =>
      new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(database.objectStoreNames, 'readwrite');
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        writes(transaction);
      });

    async function ownerKey(database: IDBDatabase, ownerId: string) {
      const stored = await requestResult(
        database.transaction('keys').objectStore('keys').get(ownerId),
      );
      if (stored instanceof CryptoKey) return stored;
      const generated = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
        'encrypt',
        'decrypt',
      ]);
      await writeAll(database, transaction =>
        transaction.objectStore('keys').put(generated, ownerId),
      );
      return generated;
    }

    type SealOptions = {
      name: string;
      rows: string;
      ownerId: string;
      metadata: Record<string, unknown>;
      additionalData: readonly unknown[];
      plaintext: unknown;
    };

    async function sealByHand(options: SealOptions) {
      const database = await openDatabase(options.name, options.rows);
      try {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ciphertext = await crypto.subtle.encrypt(
          {
            name: 'AES-GCM',
            iv,
            additionalData: encoder.encode(JSON.stringify(options.additionalData)),
          },
          await ownerKey(database, options.ownerId),
          encoder.encode(JSON.stringify(options.plaintext)),
        );
        await writeAll(database, transaction =>
          transaction.objectStore(options.rows).put({ ...options.metadata, iv, ciphertext }),
        );
      } finally {
        database.close();
      }
    }

    type OpenOptions = {
      name: string;
      rows: string;
      ownerId: string;
      id: string;
      additionalData: (stored: StoredRecord) => readonly unknown[];
    };

    async function openByHand(options: OpenOptions) {
      const database = await openDatabase(options.name, options.rows);
      try {
        const stored: StoredRecord = await requestResult(
          database.transaction(options.rows).objectStore(options.rows).get(options.id),
        );
        const plaintext = await crypto.subtle.decrypt(
          {
            name: 'AES-GCM',
            iv: stored.iv,
            additionalData: encoder.encode(JSON.stringify(options.additionalData(stored))),
          },
          await ownerKey(database, options.ownerId),
          stored.ciphertext,
        );
        const { iv: _iv, ciphertext: _ciphertext, ...metadata } = stored;
        return { metadata, payload: JSON.parse(new TextDecoder().decode(plaintext)) };
      } finally {
        database.close();
      }
    }

    const ownerId = crypto.randomUUID(),
      groupId = crypto.randomUUID(),
      now = Date.now();

    const manualDraft = {
      clientId: crypto.randomUUID(),
      merchant: 'PRIVATE-MANUAL',
      issuer: '삼성',
      amount: '4800',
      date: '2026-09-09',
      time: '12:30',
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
      document: { ...template('paper'), title: 'PRIVATE-DESIGN' },
    };
    const queuedImport = {
      transactions: [
        {
          clientId: crypto.randomUUID(),
          merchant: 'PRIVATE-OUTBOX',
          issuer: '삼성',
          amount: 5100,
          currency: 'KRW',
          date: '2026-09-08',
          time: null,
          kind: 'purchase',
          installments: 1,
          category: '카페',
          classification: 'confirmed',
          source: 'manual',
          sourceKey: null,
          refundOf: null,
        },
      ],
      resolutions: [],
      captureId: null,
    };

    const draftId = `${ownerId}:${groupId}`;
    const draftAdditionalData = (domain: string, stored: Record<string, unknown>) => [
      domain,
      stored.id,
      stored.ownerId,
      stored.groupId,
      stored.revision,
      stored.savedAt,
    ];
    const outboxAdditionalData = (stored: Record<string, unknown>) => [
      stored.id,
      stored.ownerId,
      stored.groupId,
      stored.revision,
    ];
    const designSaveAdditionalData = (stored: Record<string, unknown>) => [
      'speely-design-save-v1',
      stored.id,
      stored.ownerId,
      stored.groupId,
      stored.revision,
    ];

    const manualMetadata = { id: draftId, ownerId, groupId, revision: 3, savedAt: now };
    await sealByHand({
      name: 'speely-manual-drafts',
      rows: 'drafts',
      ownerId,
      metadata: manualMetadata,
      additionalData: draftAdditionalData('speely-manual-draft-v1', manualMetadata),
      plaintext: manualDraft,
    });
    const designDraftMetadata = { id: draftId, ownerId, groupId, revision: 2, savedAt: now };
    await sealByHand({
      name: 'speely-design-drafts',
      rows: 'drafts',
      ownerId,
      metadata: designDraftMetadata,
      additionalData: draftAdditionalData('speely-design-draft-v1', designDraftMetadata),
      plaintext: designDraft,
    });
    const outboxMetadata = {
      id: crypto.randomUUID(),
      ownerId,
      groupId,
      revision: 1,
      createdAt: now,
    };
    await sealByHand({
      name: 'speely-import-outbox',
      rows: 'requests',
      ownerId,
      metadata: outboxMetadata,
      additionalData: outboxAdditionalData(outboxMetadata),
      plaintext: queuedImport,
    });
    const designSaveMetadata = {
      id: crypto.randomUUID(),
      ownerId,
      groupId,
      revision: 1,
      createdAt: now,
    };
    await sealByHand({
      name: 'speely-design-save-requests',
      rows: 'requests',
      ownerId,
      metadata: designSaveMetadata,
      additionalData: designSaveAdditionalData(designSaveMetadata),
      plaintext: designDraft,
    });

    const readManual = await manualDrafts.loadManualDraft(ownerId, groupId);
    const readDesignDraft = await designDrafts.loadDesignDraft(ownerId, groupId);
    const readOutbox = await outbox.listPendingImports(ownerId, groupId);
    const readDesignSaves = await designSaves.loadDesignSaves(ownerId, groupId);

    const reads = { readManual, readDesignDraft, readOutbox, readDesignSaves };

    const savedManual = await manualDrafts.saveManualDraft(ownerId, groupId, 3, {
      ...manualDraft,
      merchant: 'PRIVATE-MANUAL-2',
    });
    const savedOutbox = await outbox.savePendingImport(readOutbox[0]);
    const savedDesignSave = await designSaves.savePendingDesign(readDesignSaves[0]);

    const manualOpened = await openByHand({
      name: 'speely-manual-drafts',
      rows: 'drafts',
      ownerId,
      id: draftId,
      additionalData: stored => draftAdditionalData('speely-manual-draft-v1', stored),
    });
    const outboxOpened = await openByHand({
      name: 'speely-import-outbox',
      rows: 'requests',
      ownerId,
      id: outboxMetadata.id,
      additionalData: outboxAdditionalData,
    });
    const designSaveOpened = await openByHand({
      name: 'speely-design-save-requests',
      rows: 'requests',
      ownerId,
      id: designSaveMetadata.id,
      additionalData: designSaveAdditionalData,
    });

    return {
      reads,
      writes: { savedManual, savedOutbox, savedDesignSave },
      opened: { manualOpened, outboxOpened, designSaveOpened },
      expected: {
        manualDraft,
        designDraft,
        queuedImport,
        draftId,
        outboxMetadata,
        designSaveMetadata,
      },
    };
  });

  const { reads, writes, opened, expected } = checks;
  const { manualDraft, designDraft, queuedImport, outboxMetadata, designSaveMetadata } = expected;

  expect(reads).toEqual({
    readManual: { revision: 3, payload: manualDraft },
    readDesignDraft: { revision: 2, payload: designDraft },
    readOutbox: [{ ...outboxMetadata, payload: queuedImport }],
    readDesignSaves: [{ ...designSaveMetadata, payload: designDraft }],
  });

  expect(writes.savedManual.revision).toBe(4);
  expect(opened.manualOpened).toEqual({
    metadata: {
      id: expected.draftId,
      ownerId: outboxMetadata.ownerId,
      groupId: outboxMetadata.groupId,
      revision: 4,
      savedAt: expect.any(Number),
    },
    payload: { ...manualDraft, merchant: 'PRIVATE-MANUAL-2' },
  });
  expect(writes.savedOutbox).toEqual({ ...outboxMetadata, revision: 2, payload: queuedImport });
  expect(opened.outboxOpened).toEqual({
    metadata: { ...outboxMetadata, revision: 2 },
    payload: queuedImport,
  });
  expect(writes.savedDesignSave).toEqual({
    ...designSaveMetadata,
    revision: 2,
    payload: designDraft,
  });
  expect(opened.designSaveOpened).toEqual({
    metadata: { ...designSaveMetadata, revision: 2 },
    payload: designDraft,
  });
});

test('a record with damaged metadata blocks no other owner and leaves its draft repairable', async ({
  page,
}) => {
  await page.goto('/');

  const checks = await page.evaluate(async () => {
    const manualDrafts = await import('/app/offline/manual-drafts.ts' as string),
      outbox = await import('/app/offline/import-outbox.ts' as string);

    const putRaw = (name: string, rows: string, stored: Record<string, unknown>) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('keys');
          request.result.createObjectStore(rows, { keyPath: 'id' });
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const database = request.result;
          const transaction = database.transaction(rows, 'readwrite');
          transaction.oncomplete = () => {
            database.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error);
          transaction.objectStore(rows).put(stored);
        };
      });

    const ownerId = crypto.randomUUID(),
      otherOwnerId = crypto.randomUUID(),
      groupId = crypto.randomUUID();

    await putRaw('speely-import-outbox', 'requests', {
      id: crypto.randomUUID(),
      ownerId: otherOwnerId,
      groupId,
      revision: 1,
    });
    const ownList = await outbox.listPendingImports(ownerId, groupId);

    await putRaw('speely-manual-drafts', 'drafts', {
      id: `${ownerId}:${groupId}`,
      ownerId,
      groupId,
      revision: 2,
      savedAt: 'damaged',
    });
    let loadFailed = false;
    try {
      await manualDrafts.loadManualDraft(ownerId, groupId);
    } catch {
      loadFailed = true;
    }
    const repaired = await manualDrafts.discardUnreadableManualDraft(ownerId, groupId);
    const reloaded = await manualDrafts.loadManualDraft(ownerId, groupId);

    return { ownList, loadFailed, repaired, reloaded };
  });

  expect(checks).toEqual({
    ownList: [],
    loadFailed: true,
    repaired: { revision: 3, payload: null },
    reloaded: { revision: 3, payload: null },
  });
});
