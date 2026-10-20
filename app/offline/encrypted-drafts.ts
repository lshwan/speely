import { assertOwnerWritable } from '../account/deleted-account-storage';
import { requestResult as result, transactionDone } from './indexed-db';
import { ownerEncryptionKey } from './owner-keys';
import { z } from 'zod';
import { usesNativeOutboxKey, sealNativeOutbox, openNativeOutbox } from './native-outbox';

export const draftLifetime = 7 * 86400_000;

export type EncryptedDraftState<T> = { revision: number; payload: T | null };

export function createEncryptedDraftStore<T>(
  schema: z.ZodType<T>,
  databaseName: string,
  domain: string,
) {
  type Sealed = {
    id: string;
    ownerId: string;
    groupId: string;
    revision: number;
    savedAt: number;
    iv: Uint8Array<ArrayBuffer>;
    ciphertext: ArrayBuffer;
    storage?: 'ios-keychain';
  };

  type DraftState = { revision: number; payload: T | null };
  const encode = new TextEncoder();

  function identity(ownerId: string, groupId: string) {
    z.uuid().parse(ownerId);
    z.uuid().parse(groupId);
    return `${ownerId}:${groupId}`;
  }

  function database() {
    return new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(databaseName, 1);

      req.onupgradeneeded = () => {
        req.result.createObjectStore('keys');
        req.result.createObjectStore('drafts', { keyPath: 'id' });
      };

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('다른 창의 초안을 닫고 다시 시도하세요.'));
    });
  }

  const abortMessage = '초안 저장이 취소됐어요.';
  const done = (tx: IDBTransaction) => transactionDone(tx, abortMessage);
  const keyFor = (db: IDBDatabase, ownerId: string) =>
    ownerEncryptionKey(db, ownerId, abortMessage);

  function aad(row: Omit<Sealed, 'iv' | 'ciphertext' | 'storage'>) {
    return encode.encode(
      JSON.stringify([domain, row.id, row.ownerId, row.groupId, row.revision, row.savedAt]),
    );
  }

  async function saveManualDraft(
    ownerId: string,
    groupId: string,
    revision: number,
    payload: T | null,
  ): Promise<DraftState> {
    const id = identity(ownerId, groupId);
    z.number().int().min(0).parse(revision);
    const value = schema.nullable().parse(payload);
    const db = await database();

    try {
      const metadata = { id, ownerId, groupId, revision: revision + 1, savedAt: Date.now() };
      const iv = crypto.getRandomValues(new Uint8Array(12));

      const sealed = usesNativeOutboxKey()
        ? await sealNativeOutbox(ownerId, JSON.stringify(value), aad(metadata))
        : {
            iv,
            ciphertext: await crypto.subtle.encrypt(
              { name: 'AES-GCM', iv, additionalData: aad(metadata) },
              await keyFor(db, ownerId),
              encode.encode(JSON.stringify(value)),
            ),
          };

      const tx = db.transaction(['keys', 'drafts'], 'readwrite'),
        completed = done(tx),
        drafts = tx.objectStore('drafts');

      await assertOwnerWritable(tx, ownerId);
      const previous = (await result(drafts.get(id))) as Sealed | undefined;

      if (
        (previous?.revision ?? 0) !== revision ||
        (previous && (previous.ownerId !== ownerId || previous.groupId !== groupId))
      ) {
        await completed;
        throw new Error('다른 창에서 초안을 바꿨어요. 창을 닫고 새로고침한 뒤 다시 확인하세요.');
      }

      // Encrypted null is a tombstone: old writers cannot resurrect a deleted draft.
      drafts.put({ ...metadata, ...sealed });
      await completed;
      return { revision: metadata.revision, payload: value };
    } finally {
      db.close();
    }
  }

  async function loadManualDraft(ownerId: string, groupId: string): Promise<DraftState> {
    const id = identity(ownerId, groupId),
      db = await database();

    let expired: Sealed | undefined;

    try {
      const row = (await result(db.transaction('drafts').objectStore('drafts').get(id))) as
        Sealed | undefined;
      if (!row) return { revision: 0, payload: null };
      if (row.id !== id || row.ownerId !== ownerId || row.groupId !== groupId)
        throw new Error('초안의 계정 정보를 확인할 수 없어요.');
      const payload = await decodeDraft(db, ownerId, row);

      if (payload && Date.now() - row.savedAt >= draftLifetime) expired = row;
      else return { revision: row.revision, payload };
    } finally {
      db.close();
    }

    return saveManualDraft(ownerId, groupId, expired!.revision, null);
  }

  async function decodeDraft(db: IDBDatabase, ownerId: string, row: Sealed) {
    const plaintext =
      row.storage === 'ios-keychain'
        ? await openNativeOutbox(ownerId, row.iv, row.ciphertext, aad(row))
        : new TextDecoder().decode(
            await crypto.subtle.decrypt(
              { name: 'AES-GCM', iv: row.iv, additionalData: aad(row) },
              await keyFor(db, ownerId),
              row.ciphertext,
            ),
          );
    return schema.nullable().parse(JSON.parse(plaintext));
  }

  // A readable draft is never discarded by the repair path, including one saved by another tab.
  async function discardUnreadableManualDraft(
    ownerId: string,
    groupId: string,
  ): Promise<DraftState> {
    const id = identity(ownerId, groupId),
      db = await database();

    let revision: number;

    try {
      const row = (await result(db.transaction('drafts').objectStore('drafts').get(id))) as
        Sealed | undefined;
      if (!row) throw new Error('초안 상태가 바뀌었어요. 초안 다시 확인을 눌러 주세요.');
      if (row.id !== id || row.ownerId !== ownerId || row.groupId !== groupId)
        throw new Error('초안의 계정 정보를 확인할 수 없어요.');
      revision = z
        .number()
        .int()
        .min(1)
        .max(Number.MAX_SAFE_INTEGER - 1)
        .parse(row.revision);
      let readable = false;

      try {
        await decodeDraft(db, ownerId, row);
        readable = true;
      } catch {
        /* Only a decoding failure permits repair. */
      }

      if (readable)
        throw new Error(
          '지금은 초안을 읽을 수 있어요. 삭제하지 않았어요. 초안 다시 확인을 눌러 주세요.',
        );
    } finally {
      db.close();
    }

    return saveManualDraft(ownerId, groupId, revision, null);
  }

  return {
    save: saveManualDraft,
    load: loadManualDraft,
    discardUnreadable: discardUnreadableManualDraft,
  };
}
