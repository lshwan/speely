import { assertOwnerWritable } from '../account/deleted-account-storage';
import { requestResult as result, transactionDone } from './indexed-db';
import { ownerEncryptionKey } from './owner-keys';
import { usesNativeOutboxKey, sealNativeOutbox, openNativeOutbox } from './native-outbox';
import { designDraftSchema, type DesignDraft } from './design-drafts';
import { sameDesignContent } from '../../domain/design-equality';

type PendingDesignSave = {
  id: string;
  ownerId: string;
  groupId: string;
  revision: number;
  createdAt: number;
  payload: DesignDraft;
};

type Sealed = Omit<PendingDesignSave, 'payload'> & {
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
  storage?: 'ios-keychain';
};

const encoder = new TextEncoder();

function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('speely-design-save-requests', 1);

    request.onupgradeneeded = () => {
      request.result.createObjectStore('keys');
      request.result.createObjectStore('requests', { keyPath: 'id' });
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('다른 창의 대기함을 닫고 다시 시도하세요.'));
  });
}

const abortMessage = '대기함 저장이 취소됐어요.';

const done = (tx: IDBTransaction) => transactionDone(tx, abortMessage);

const keyFor = (db: IDBDatabase, ownerId: string) => ownerEncryptionKey(db, ownerId, abortMessage);

function aad(record: Pick<PendingDesignSave, 'id' | 'ownerId' | 'groupId' | 'revision'>) {
  return encoder.encode(
    JSON.stringify([
      'speely-design-save-v1',
      record.id,
      record.ownerId,
      record.groupId,
      record.revision,
    ]),
  );
}

export async function loadDesignSaves(ownerId: string, groupId: string) {
  const db = await database();

  try {
    const records = (
      (await result(db.transaction('requests').objectStore('requests').getAll())) as Sealed[]
    ).filter(row => row.ownerId === ownerId && row.groupId === groupId);
    if (!records.length) return [];

    return await Promise.all(
      records
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(async record => {
          const plaintext =
            record.storage === 'ios-keychain'
              ? await openNativeOutbox(ownerId, record.iv, record.ciphertext, aad(record))
              : new TextDecoder().decode(
                  await crypto.subtle.decrypt(
                    { name: 'AES-GCM', iv: record.iv, additionalData: aad(record) },
                    await keyFor(db, ownerId),
                    record.ciphertext,
                  ),
                );

          return {
            id: record.id,
            ownerId,
            groupId,
            revision: record.revision,
            createdAt: record.createdAt,
            payload: designDraftSchema.parse(JSON.parse(plaintext)),
          };
        }),
    );
  } finally {
    db.close();
  }
}

export async function savePendingDesign(record: PendingDesignSave): Promise<PendingDesignSave> {
  const payload = designDraftSchema.parse(record.payload);
  const db = await database();

  try {
    const next = { ...record, payload, revision: record.revision + 1 };
    const iv = crypto.getRandomValues(new Uint8Array(12));

    const sealed = usesNativeOutboxKey()
      ? await sealNativeOutbox(record.ownerId, JSON.stringify(payload), aad(next))
      : {
          iv,
          ciphertext: await crypto.subtle.encrypt(
            { name: 'AES-GCM', iv, additionalData: aad(next) },
            await keyFor(db, record.ownerId),
            encoder.encode(JSON.stringify(payload)),
          ),
        };

    const tx = db.transaction(['keys', 'requests'], 'readwrite');
    const completed = done(tx);
    const requests = tx.objectStore('requests');

    await assertOwnerWritable(tx, record.ownerId);
    const previous = (await result(requests.get(record.id))) as Sealed | undefined;

    if (
      (previous?.revision ?? 0) !== record.revision ||
      (previous && (previous.ownerId !== record.ownerId || previous.groupId !== record.groupId))
    ) {
      await completed;
      throw new Error('다른 창에서 대기 내역을 변경했어요. 닫았다가 다시 확인하세요.');
    }

    const { payload: _payload, ...metadata } = next;
    requests.put({ ...metadata, ...sealed });
    await completed;
    return next;
  } finally {
    db.close();
  }
}

async function removePendingDesign(record: PendingDesignSave) {
  const db = await database();

  try {
    const tx = db.transaction(['keys', 'requests'], 'readwrite');
    const completed = done(tx);
    const requests = tx.objectStore('requests');

    await assertOwnerWritable(tx, record.ownerId);
    const previous = (await result(requests.get(record.id))) as Sealed | undefined;

    if (
      previous &&
      (previous.ownerId !== record.ownerId ||
        previous.groupId !== record.groupId ||
        previous.revision !== record.revision)
    ) {
      await completed;
      throw new Error('다른 창에서 대기 내역을 변경했어요. 다시 확인하세요.');
    }

    requests.delete(record.id);
    await completed;
  } finally {
    db.close();
  }
}

export type DesignSaveState = PendingDesignSave;

export function sameDesignRequest(a: DesignDraft, b: DesignDraft) {
  return a.id === b.id && a.revision === b.revision && sameDesignContent(a.document, b.document);
}

export async function prepareDesignSave(
  ownerId: string,
  groupId: string,
  request: DesignDraft,
  replace?: DesignDraft,
): Promise<DesignSaveState> {
  const pending = await loadDesignSaves(ownerId, groupId);
  const matching = pending.find(row => sameDesignRequest(row.payload, request));
  if (matching) return matching;
  const old = replace ? pending.find(row => sameDesignRequest(row.payload, replace)) : undefined;
  if (replace && !old)
    throw new Error('다른 창에서 저장 요청을 변경했어요. 저장 요청을 다시 확인하세요.');
  return savePendingDesign(
    old
      ? { ...old, payload: request }
      : {
          id: crypto.randomUUID(),
          ownerId,
          groupId,
          revision: 0,
          createdAt: Date.now(),
          payload: request,
        },
  );
}

export async function finishDesignSave(ownerId: string, groupId: string, state: DesignSaveState) {
  if (state.ownerId !== ownerId || state.groupId !== groupId)
    throw new Error('저장 요청의 계정과 가계부를 확인하세요.');
  await removePendingDesign(state);
}
