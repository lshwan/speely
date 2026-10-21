import { z } from 'zod';

const deletedOwnerKey = (ownerId: string) => `deleted:${z.uuid().parse(ownerId)}`;

export function assertOwnerWritable(tx: IDBTransaction, ownerId: string) {
  return new Promise<void>((resolve, reject) => {
    const request = tx.objectStore('keys').get(deletedOwnerKey(ownerId));
    request.onerror = () => reject(request.error);
    request.onsuccess = () =>
      request.result
        ? reject(new Error('탈퇴한 계정의 기기 자료는 다시 저장할 수 없어요.'))
        : resolve();
  });
}

const databases = [
  ['speely-manual-drafts', 'drafts'],
  ['speely-import-drafts', 'drafts'],
  ['speely-design-drafts', 'drafts'],
  ['speely-import-outbox', 'requests'],
  ['speely-design-save-requests', 'requests'],
] as const;

// Each database commits erasure and its durable write tombstone together. A
// repeated call resumes partial cleanup; other accounts and their keys survive.
export async function deleteLocalAccountStorage(ownerId: string) {
  z.uuid().parse(ownerId);

  for (const [name, rows] of databases) {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 1);

      request.onupgradeneeded = () => {
        request.result.createObjectStore('keys');
        request.result.createObjectStore(rows, { keyPath: 'id' });
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);

      request.onblocked = () =>
        reject(new Error('다른 창을 닫고 기기 자료 삭제를 다시 시도하세요.'));
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['keys', rows], 'readwrite');

        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error('기기 자료 삭제를 다시 시도하세요.'));
        tx.onerror = () => reject(tx.error);

        tx.objectStore('keys').put(true, deletedOwnerKey(ownerId));
        tx.objectStore('keys').delete(ownerId);

        const cursor = tx.objectStore(rows).openCursor();

        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return;
          if (row.value.ownerId === ownerId) row.delete();
          row.continue();
        };
      });
    } finally {
      db.close();
    }
  }
}
