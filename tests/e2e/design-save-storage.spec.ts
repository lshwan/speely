import { test, expect } from '@playwright/test';

test('design save queue encrypts requests, isolates scope, rejects stale cleanup and does not expire uncertain writes', async ({
  page,
}) => {
  await page.goto('/');

  const result = await page.evaluate(async () => {
    const q = await import('/app/offline/design-save-queue.ts' as string),
      { template } = await import('/domain/templates.ts' as string);

    const owner = crypto.randomUUID(),
      group = crypto.randomUUID();

    const first = {
      id: crypto.randomUUID(),
      revision: 0,
      document: { ...template('paper'), title: 'PRIVATE-SAVE-REQUEST' },
    };
    const state = await q.prepareDesignSave(owner, group, first);
    const other = await q.loadDesignSaves(crypto.randomUUID(), group);
    const otherGroup = await q.loadDesignSaves(owner, crypto.randomUUID());

    const now = Date.now;
    let retained;

    try {
      Date.now = () => now() + 8 * 86400000;
      retained = (await q.loadDesignSaves(owner, group))[0]?.payload;
    } finally {
      Date.now = now;
    }

    const next = { ...first, revision: 2, document: { ...first.document, theme: 'peach' } };
    const parallel = await q.prepareDesignSave(owner, group, next);
    const conflict = parallel.id !== state.id;
    await q.prepareDesignSave(owner, group, { ...first, revision: 1 }, first);

    let stale = false;

    try {
      await q.finishDesignSave(owner, group, state);
    } catch {
      stale = true;
    }

    const preserved = (await q.loadDesignSaves(owner, group))[0]?.payload;

    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('speely-design-save-requests');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });

    const record = await new Promise<any>((resolve, reject) => {
      const r = db.transaction('requests').objectStore('requests').get(state.id);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });

    const encrypted =
      record.ciphertext instanceof ArrayBuffer &&
      !('payload' in record) &&
      !('document' in record) &&
      !new TextDecoder().decode(record.ciphertext).includes(first.document.title);

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('requests', 'readwrite');
      tx.objectStore('requests').put({ ...record, revision: record.revision + 1 });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    db.close();

    let tampered = false;

    try {
      await q.loadDesignSaves(owner, group);
    } catch {
      tampered = true;
    }

    return {
      isolated: other.length === 0 && otherGroup.length === 0,
      retained: retained?.id === first.id,
      conflict,
      stale,
      preserved: preserved?.revision === 1,
      encrypted,
      tampered,
    };
  });

  expect(result).toEqual({
    isolated: true,
    retained: true,
    conflict: true,
    stale: true,
    preserved: true,
    encrypted: true,
    tampered: true,
  });
});
