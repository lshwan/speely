import { z } from 'zod';
import { assertOwnerWritable } from '../account/deleted-account-storage';
import { requestResult, transactionDone } from './indexed-db';
import { openNativeOutbox, sealNativeOutbox, usesNativeOutboxKey } from './native-outbox';
import { ownerEncryptionKey } from './owner-keys';

const databaseVersion = 1;

const ownerKeyStoreName = 'keys';

const ivByteLength = 12;

export const sealedRecordMetadataSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  groupId: z.string(),
  revision: z.number().int().min(0),
});

export type SealedRecordMetadata = z.infer<typeof sealedRecordMetadataSchema>;

const recordScopeSchema = sealedRecordMetadataSchema.pick({ ownerId: true, groupId: true });

const sealedPartSchema = z.object({
  iv: z.custom<Uint8Array<ArrayBuffer>>(
    stored => stored instanceof Uint8Array && stored.buffer instanceof ArrayBuffer,
  ),
  ciphertext: z.instanceof(ArrayBuffer),
  storage: z.literal('ios-keychain').optional(),
});

type SealedPart = z.infer<typeof sealedPartSchema>;

type SealedRecordStoreDefinition<Metadata extends SealedRecordMetadata, Payload> = {
  databaseName: string;
  recordStoreName: string;
  metadataSchema: z.ZodType<Metadata>;
  payloadSchema: z.ZodType<Payload>;
  additionalData: (metadata: Metadata) => readonly unknown[];
  blockedMessage: string;
  abortedMessage: string;
};

type OpenedRecord<Metadata, Payload> = {
  metadata: Metadata;
  payload: Payload;
};

type ReadRecord<Metadata, Payload> =
  | ({ type: 'readable' } & OpenedRecord<Metadata, Payload>)
  | { type: 'unreadable'; metadata: SealedRecordMetadata; error: unknown };

type WriteRecordOptions<Metadata, Payload> = {
  current: Metadata;
  payload: Payload;
  staleMessage: string;
};

type RemoveRecordOptions<Metadata> = {
  current: Metadata;
  staleMessage: string;
};

type SealedRecordStore<Metadata extends SealedRecordMetadata, Payload> = {
  read: (ownerId: string, id: string) => Promise<ReadRecord<Metadata, Payload> | undefined>;
  listGroup: (ownerId: string, groupId: string) => Promise<OpenedRecord<Metadata, Payload>[]>;
  write: (
    options: WriteRecordOptions<Metadata, Payload>,
  ) => Promise<OpenedRecord<Metadata, Payload>>;
  remove: (options: RemoveRecordOptions<Metadata>) => Promise<void>;
};

/** One IndexedDB database of records sealed with their owner's key, read and changed by revision. */
export function createSealedRecordStore<Metadata extends SealedRecordMetadata, Payload>(
  definition: SealedRecordStoreDefinition<Metadata, Payload>,
): SealedRecordStore<Metadata, Payload> {
  const { recordStoreName, metadataSchema, payloadSchema, abortedMessage } = definition;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function openDatabase(): Promise<IDBDatabase> {
    return new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(definition.databaseName, databaseVersion);

      request.onupgradeneeded = () => {
        request.result.createObjectStore(ownerKeyStoreName);
        request.result.createObjectStore(recordStoreName, { keyPath: 'id' });
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error(definition.blockedMessage));
    });
  }

  async function withDatabase<Outcome>(
    work: (database: IDBDatabase) => Promise<Outcome>,
  ): Promise<Outcome> {
    const database = await openDatabase();

    try {
      return await work(database);
    } finally {
      database.close();
    }
  }

  const additionalData = (metadata: Metadata) =>
    encoder.encode(JSON.stringify(definition.additionalData(metadata)));

  const ownerKey = (database: IDBDatabase, ownerId: string) =>
    ownerEncryptionKey(database, ownerId, abortedMessage);

  async function seal(
    database: IDBDatabase,
    metadata: Metadata,
    payload: Payload,
  ): Promise<SealedPart> {
    const plaintext = JSON.stringify(payload);
    if (usesNativeOutboxKey())
      return sealNativeOutbox(metadata.ownerId, plaintext, additionalData(metadata));

    const iv = crypto.getRandomValues(new Uint8Array(ivByteLength));
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: additionalData(metadata) },
      await ownerKey(database, metadata.ownerId),
      encoder.encode(plaintext),
    );
    return { iv, ciphertext };
  }

  type UnsealOptions = {
    database: IDBDatabase;
    ownerId: string;
    metadata: Metadata;
    stored: unknown;
  };

  async function unseal({ database, ownerId, metadata, stored }: UnsealOptions): Promise<Payload> {
    const { iv, ciphertext, storage } = sealedPartSchema.parse(stored);

    const plaintext =
      storage === 'ios-keychain'
        ? await openNativeOutbox({
            ownerId,
            iv,
            ciphertext,
            additionalData: additionalData(metadata),
          })
        : decoder.decode(
            await crypto.subtle.decrypt(
              { name: 'AES-GCM', iv, additionalData: additionalData(metadata) },
              await ownerKey(database, ownerId),
              ciphertext,
            ),
          );

    return payloadSchema.parse(JSON.parse(plaintext));
  }

  function read(ownerId: string, id: string): Promise<ReadRecord<Metadata, Payload> | undefined> {
    return withDatabase(async database => {
      const stored: unknown = await requestResult(
        database.transaction(recordStoreName).objectStore(recordStoreName).get(id),
      );
      if (stored === undefined) return undefined;

      const identity = sealedRecordMetadataSchema.parse(stored);
      try {
        const metadata = metadataSchema.parse(stored);
        const payload = await unseal({ database, ownerId, metadata, stored });
        return { type: 'readable', metadata, payload };
      } catch (error) {
        return { type: 'unreadable', metadata: identity, error };
      }
    });
  }

  function listGroup(ownerId: string, groupId: string): Promise<OpenedRecord<Metadata, Payload>[]> {
    return withDatabase(async database => {
      const storedRecords: unknown[] = await requestResult(
        database.transaction(recordStoreName).objectStore(recordStoreName).getAll(),
      );

      const groupRecords = storedRecords.filter(stored => {
        const scope = recordScopeSchema.safeParse(stored);
        return scope.success && scope.data.ownerId === ownerId && scope.data.groupId === groupId;
      });

      return Promise.all(
        groupRecords.map(async stored => {
          const metadata = metadataSchema.parse(stored);
          return { metadata, payload: await unseal({ database, ownerId, metadata, stored }) };
        }),
      );
    });
  }

  type ChangeOptions = {
    database: IDBDatabase;
    current: Metadata;
    staleMessage: string;
    isCurrent: (stored: unknown) => boolean;
    change: (records: IDBObjectStore) => void;
  };

  async function changeIfCurrent(options: ChangeOptions): Promise<void> {
    const { database, current } = options;
    const transaction = database.transaction([ownerKeyStoreName, recordStoreName], 'readwrite');
    const completed = transactionDone(transaction, abortedMessage);
    const records = transaction.objectStore(recordStoreName);

    await assertOwnerWritable(transaction, current.ownerId);
    const stored: unknown = await requestResult(records.get(current.id));

    if (!options.isCurrent(stored)) {
      await completed;
      throw new Error(options.staleMessage);
    }

    options.change(records);
    await completed;
  }

  async function write({
    current,
    payload,
    staleMessage,
  }: WriteRecordOptions<Metadata, Payload>): Promise<OpenedRecord<Metadata, Payload>> {
    const parsedPayload = payloadSchema.parse(payload);
    // Parsing strips any payload field the caller passed, so nothing unsealed reaches the store.
    const metadata = { ...metadataSchema.parse(current), revision: current.revision + 1 };

    return withDatabase(async database => {
      const sealed = await seal(database, metadata, parsedPayload);

      await changeIfCurrent({
        database,
        current,
        staleMessage,
        isCurrent: stored =>
          stored === undefined ? current.revision === 0 : isSameRevision(stored, current),
        change: records => records.put({ ...metadata, ...sealed }),
      });

      return { metadata, payload: parsedPayload };
    });
  }

  function remove({ current, staleMessage }: RemoveRecordOptions<Metadata>): Promise<void> {
    return withDatabase(database =>
      changeIfCurrent({
        database,
        current,
        staleMessage,
        isCurrent: stored => stored === undefined || isSameRevision(stored, current),
        change: records => records.delete(current.id),
      }),
    );
  }

  return { read, listGroup, write, remove };
}

function isSameRevision(stored: unknown, current: SealedRecordMetadata): boolean {
  const parsed = sealedRecordMetadataSchema.safeParse(stored);
  return (
    parsed.success &&
    parsed.data.ownerId === current.ownerId &&
    parsed.data.groupId === current.groupId &&
    parsed.data.revision === current.revision
  );
}
